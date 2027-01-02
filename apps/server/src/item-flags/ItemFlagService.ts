import {
  AlreadyExists,
  ItemFlag,
  ItemTypeFlags,
  type QuoteTypeId,
  type SaveItemFlagPayload,
  SpecFlags,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { notFound } from "../shared/refusals.ts";
import { atomic, rowAs, rowsAs, rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";

/**
 * Item flags (Setup > Item flags; Trello card 70): the flags, the flags each quote sheet type
 * gives its items, and the extra flags on one item. List queries read an item's flags with the
 * SQL function `item_flag_ids(spec_id, item_type)` (migration 20270204120000_item_flags).
 */

const readFlags = rowsAs(ItemFlag);
const readTypes = rowsAs(ItemTypeFlags);
const readSpecFlags = rowAs(SpecFlags);
const readIds = rowsOf({ id: Schema.Int });

export class ItemFlagService extends Context.Service<ItemFlagService>()(
  "rl-one/item-flags/ItemFlagService",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const flags = sql`SELECT id, name, colour FROM item_flags ORDER BY id`.pipe(readFlags);

      const setup = Effect.gen(function* () {
        const types = yield* sql`
          SELECT item_type AS "itemType", array_agg(flag_id ORDER BY flag_id) AS "flagIds"
          FROM item_type_flags GROUP BY item_type ORDER BY item_type
        `.pipe(readTypes);
        return { flags: yield* flags, types };
      }).pipe(Effect.withSpan("ItemFlagService.setup"));

      /** Refuse ids that are not flags. */
      const checkFlags = Effect.fn("ItemFlagService.checkFlags")(function* (
        ids: ReadonlyArray<number>,
      ) {
        if (ids.length === 0) return;
        const found = yield* sql`SELECT id FROM item_flags WHERE id IN ${sql.in(ids)}`.pipe(
          readIds,
        );
        const known = new Set(found.map((r) => r.id));
        const missing = ids.find((id) => !known.has(id));
        if (missing !== undefined) {
          return yield* notFound("ItemFlag", missing);
        }
      });

      const save = Effect.fn("ItemFlagService.save")(function* (input: SaveItemFlagPayload) {
        const name = input.name.trim();
        const clash = yield* sql`
          SELECT id FROM item_flags
          WHERE lower(name) = lower(${name}) AND id <> ${input.id ?? 0}
        `.pipe(readIds);
        if (clash.length > 0) return yield* new AlreadyExists({ entity: "ItemFlag", key: name });
        const write =
          input.id === undefined
            ? sql`INSERT INTO item_flags (name, colour) VALUES (${name}, ${input.colour})
                  RETURNING id, name, colour`
            : sql`UPDATE item_flags SET name = ${name}, colour = ${input.colour}, updated_at = now()
                  WHERE id = ${input.id}
                  RETURNING id, name, colour`;
        return yield* write.pipe(readFlags, oneOr(notFound("ItemFlag", input.id)));
      });

      const remove = Effect.fn("ItemFlagService.remove")(function* (id: number) {
        const rows = yield* sql`DELETE FROM item_flags WHERE id = ${id} RETURNING id`.pipe(
          Effect.orDie,
        );
        if (rows.length === 0) return yield* notFound("ItemFlag", id);
      });

      /** Puts `flagIds` in place of the flags `owner`, an item type or one item, has. */
      const replaceFlags = Effect.fnUntraced(function* (
        table: "item_type_flags" | "spec_flags",
        column: "item_type" | "spec_id",
        owner: QuoteTypeId | number,
        flagIds: ReadonlyArray<number>,
      ) {
        const ids = [...new Set(flagIds)];
        yield* checkFlags(ids);
        yield* Effect.gen(function* () {
          yield* sql`DELETE FROM ${sql(table)} WHERE ${sql(column)} = ${owner}`;
          for (const id of ids) {
            yield* sql`INSERT INTO ${sql(table)} (${sql(column)}, flag_id) VALUES (${owner}, ${id})`;
          }
        }).pipe(atomic(sql));
      });

      const setTypeFlags = Effect.fn("ItemFlagService.setTypeFlags")(function* (
        itemType: QuoteTypeId,
        flagIds: ReadonlyArray<number>,
      ) {
        yield* replaceFlags("item_type_flags", "item_type", itemType, flagIds);
      });

      const specId = (specNo: string) =>
        sql`SELECT id FROM specs WHERE item_no = ${specNo}`.pipe(
          readIds,
          oneOr(notFound("Spec", specNo)),
          Effect.map((row) => row.id),
        );

      const specFlags = Effect.fn("ItemFlagService.specFlags")(function* (specNo: string) {
        const id = yield* specId(specNo);
        return yield* sql`
          WITH t AS (SELECT spec_item_type(${id}) AS item_type)
          SELECT t.item_type AS "itemType",
                 coalesce((SELECT array_agg(flag_id ORDER BY flag_id) FROM item_type_flags
                           WHERE item_type = t.item_type), '{}') AS "typeFlagIds",
                 coalesce((SELECT array_agg(flag_id ORDER BY flag_id) FROM spec_flags
                           WHERE spec_id = ${id}), '{}') AS "extraFlagIds"
          FROM t
        `.pipe(readSpecFlags);
      });

      const setSpecFlags = Effect.fn("ItemFlagService.setSpecFlags")(function* (
        specNo: string,
        flagIds: ReadonlyArray<number>,
      ) {
        yield* replaceFlags("spec_flags", "spec_id", yield* specId(specNo), flagIds);
      });

      return { setup, save, remove, setTypeFlags, specFlags, setSpecFlags };
    }),
  },
) {
  static readonly layer = Layer.effect(ItemFlagService, ItemFlagService.make);
}
