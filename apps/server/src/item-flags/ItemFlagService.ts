import {
  AlreadyExists,
  ItemFlag,
  type ItemFlagSetup,
  ItemTypeFlags,
  NotFound,
  type QuoteTypeId,
  type SaveItemFlagPayload,
  SpecFlags,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Item flags (Setup > Item flags; Trello card 70): the flags, the flags each quote sheet type
 * gives its items, and the extra flags on one item. List queries read an item's flags with the
 * SQL function `item_flag_ids(spec_id, item_type)` (migration 20270204120000_item_flags).
 */

const decodeFlags = Schema.decodeUnknownEffect(Schema.Array(ItemFlag));
const decodeTypes = Schema.decodeUnknownEffect(Schema.Array(ItemTypeFlags));
const decodeSpecFlags = Schema.decodeUnknownEffect(Schema.Array(SpecFlags));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** Drop repeats and keep the order given. */
const distinct = (ids: ReadonlyArray<number>) => [...new Set(ids)];

export class ItemFlagService extends Context.Service<
  ItemFlagService,
  {
    readonly setup: Effect.Effect<ItemFlagSetup>;
    readonly save: (
      input: SaveItemFlagPayload,
    ) => Effect.Effect<ItemFlag, NotFound | AlreadyExists>;
    readonly remove: (id: number) => Effect.Effect<void, NotFound>;
    readonly setTypeFlags: (
      itemType: QuoteTypeId,
      flagIds: ReadonlyArray<number>,
    ) => Effect.Effect<void, NotFound>;
    readonly specFlags: (specNo: string) => Effect.Effect<SpecFlags, NotFound>;
    readonly setSpecFlags: (
      specNo: string,
      flagIds: ReadonlyArray<number>,
    ) => Effect.Effect<void, NotFound>;
  }
>()("rl-one/item-flags/ItemFlagService") {
  static readonly layer = Layer.effect(
    ItemFlagService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const flags = sql`SELECT id, name, colour FROM item_flags ORDER BY id`.pipe(
        Effect.flatMap(decodeFlags),
        Effect.orDie,
      );

      const setup = Effect.gen(function* () {
        const types = yield* sql`
          SELECT item_type AS "itemType", array_agg(flag_id ORDER BY flag_id) AS "flagIds"
          FROM item_type_flags GROUP BY item_type ORDER BY item_type
        `.pipe(Effect.flatMap(decodeTypes), Effect.orDie);
        return { flags: yield* flags, types };
      }).pipe(Effect.withSpan("ItemFlagService.setup"));

      /** Refuse ids that are not flags. */
      const checkFlags = Effect.fn("ItemFlagService.checkFlags")(function* (
        ids: ReadonlyArray<number>,
      ) {
        if (ids.length === 0) return;
        const found = yield* sql`SELECT id FROM item_flags WHERE id IN ${sql.in(ids)}`.pipe(
          Effect.flatMap(decodeIds),
          Effect.orDie,
        );
        const known = new Set(found.map((r) => r.id));
        const missing = ids.find((id) => !known.has(id));
        if (missing !== undefined) {
          return yield* new NotFound({ entity: "ItemFlag", key: String(missing) });
        }
      });

      const save = Effect.fn("ItemFlagService.save")(function* (input: SaveItemFlagPayload) {
        const name = input.name.trim();
        const clash = yield* sql`
          SELECT id FROM item_flags
          WHERE lower(name) = lower(${name}) AND id <> ${input.id ?? 0}
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (clash.length > 0) return yield* new AlreadyExists({ entity: "ItemFlag", key: name });
        const rows =
          input.id === undefined
            ? yield* sql`
                INSERT INTO item_flags (name, colour) VALUES (${name}, ${input.colour})
                RETURNING id, name, colour
              `.pipe(Effect.flatMap(decodeFlags), Effect.orDie)
            : yield* sql`
                UPDATE item_flags SET name = ${name}, colour = ${input.colour}, updated_at = now()
                WHERE id = ${input.id}
                RETURNING id, name, colour
              `.pipe(Effect.flatMap(decodeFlags), Effect.orDie);
        const saved = rows[0];
        if (saved === undefined) {
          return yield* new NotFound({ entity: "ItemFlag", key: String(input.id) });
        }
        return saved;
      });

      const remove = Effect.fn("ItemFlagService.remove")(function* (id: number) {
        const rows = yield* sql`DELETE FROM item_flags WHERE id = ${id} RETURNING id`.pipe(
          Effect.orDie,
        );
        if (rows.length === 0) return yield* new NotFound({ entity: "ItemFlag", key: String(id) });
      });

      const setTypeFlags = Effect.fn("ItemFlagService.setTypeFlags")(function* (
        itemType: QuoteTypeId,
        flagIds: ReadonlyArray<number>,
      ) {
        const ids = distinct(flagIds);
        yield* checkFlags(ids);
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`DELETE FROM item_type_flags WHERE item_type = ${itemType}`;
              for (const id of ids) {
                yield* sql`INSERT INTO item_type_flags (item_type, flag_id) VALUES (${itemType}, ${id})`;
              }
            }),
          )
          .pipe(Effect.orDie);
      });

      const specId = Effect.fn("ItemFlagService.specId")(function* (specNo: string) {
        const rows = yield* sql`SELECT id FROM specs WHERE item_no = ${specNo}`.pipe(
          Effect.flatMap(decodeIds),
          Effect.orDie,
        );
        const row = rows[0];
        if (row === undefined) return yield* new NotFound({ entity: "Spec", key: specNo });
        return row.id;
      });

      const specFlags = Effect.fn("ItemFlagService.specFlags")(function* (specNo: string) {
        const id = yield* specId(specNo);
        const rows = yield* sql`
          WITH t AS (SELECT spec_item_type(${id}) AS item_type)
          SELECT t.item_type AS "itemType",
                 coalesce((SELECT array_agg(flag_id ORDER BY flag_id) FROM item_type_flags
                           WHERE item_type = t.item_type), '{}') AS "typeFlagIds",
                 coalesce((SELECT array_agg(flag_id ORDER BY flag_id) FROM spec_flags
                           WHERE spec_id = ${id}), '{}') AS "extraFlagIds"
          FROM t
        `.pipe(Effect.flatMap(decodeSpecFlags), Effect.orDie);
        return rows[0]!;
      });

      const setSpecFlags = Effect.fn("ItemFlagService.setSpecFlags")(function* (
        specNo: string,
        flagIds: ReadonlyArray<number>,
      ) {
        const id = yield* specId(specNo);
        const ids = distinct(flagIds);
        yield* checkFlags(ids);
        yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`DELETE FROM spec_flags WHERE spec_id = ${id}`;
              for (const flagId of ids) {
                yield* sql`INSERT INTO spec_flags (spec_id, flag_id) VALUES (${id}, ${flagId})`;
              }
            }),
          )
          .pipe(Effect.orDie);
      });

      return { setup, save, remove, setTypeFlags, specFlags, setSpecFlags };
    }),
  );
}
