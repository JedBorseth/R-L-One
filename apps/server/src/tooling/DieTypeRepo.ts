import { AlreadyExists, DieTypeSetup, NotFound, ValidationFailed } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";

/**
 * Die types (Setup > Die types; Trello card 88): Flatbed, 66" Rotary, Pioneer and whatever
 * managers add. Dies and tooling PO lines name a type by its code, which never changes, so a
 * rename shows everywhere at once. A retired type stays on the dies that have it and can't be
 * picked again.
 */

const decodeRetired = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ name: Schema.String, retired: Schema.Boolean })),
);

/**
 * Refuses a die type that can't be picked: one that doesn't exist, or a retired one. `current`
 * is what the die or line already has, which it may keep even once retired.
 */
export const checkDieType = Effect.fn("DieTypes.check")(function* (
  sql: SqlClient.SqlClient,
  code: string | null | undefined,
  current: string | null = null,
) {
  if (code === null || code === undefined || code === current) return;
  const [type] = yield* sql`
    SELECT name, retired_at IS NOT NULL AS retired FROM die_types WHERE code = ${code}
  `.pipe(Effect.flatMap(decodeRetired), Effect.orDie);
  if (!type) return yield* new ValidationFailed({ message: `There is no die type ${code}` });
  if (type.retired) {
    return yield* new ValidationFailed({
      message: `The ${type.name} die type is retired: pick another`,
    });
  }
});

/** A code for a new type from its name: "66\" Rotary" is `66_rotary`. */
const codeFrom = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24) || "type";

export class DieTypeRepo extends Context.Service<
  DieTypeRepo,
  {
    readonly list: Effect.Effect<ReadonlyArray<DieTypeSetup>>;
    readonly save: (input: {
      readonly code?: string;
      readonly name: string;
    }) => Effect.Effect<DieTypeSetup, NotFound | AlreadyExists>;
    readonly setRetired: (input: {
      readonly code: string;
      readonly retired: boolean;
    }) => Effect.Effect<DieTypeSetup, NotFound>;
    readonly reorder: (
      codes: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<DieTypeSetup>, ValidationFailed>;
  }
>()("rl-one/tooling/DieTypeRepo") {
  static readonly layer = Layer.effect(
    DieTypeRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decode = decodeRows(DieTypeSetup);
      const select = sql`
        SELECT d.code, d.name, d.sort_order AS "sortOrder", d.retired_at IS NOT NULL AS retired,
               (SELECT count(*)::int FROM tooling t
                WHERE t.die_type = d.code AND t.condition <> 'retired') AS "dieCount"
        FROM die_types d
      `;

      const list = decode(sql`${select} ORDER BY d.sort_order, upper(d.name)`).pipe(
        Effect.withSpan("DieTypeRepo.list"),
      );

      const get = Effect.fn("DieTypeRepo.get")(function* (code: string) {
        const [type] = yield* decode(sql`${select} WHERE d.code = ${code}`);
        if (!type) return yield* new NotFound({ entity: "Die type", key: code });
        return type;
      });

      const save = Effect.fn("DieTypeRepo.save")(function* (input: {
        readonly code?: string;
        readonly name: string;
      }) {
        const name = input.name.trim();
        return yield* sql
          .withTransaction(
            Effect.gen(function* () {
              yield* sql`LOCK TABLE die_types IN SHARE ROW EXCLUSIVE MODE`;
              const clash = yield* sql`
                SELECT code FROM die_types
                WHERE upper(name) = upper(${name}) AND code <> ${input.code ?? ""}
              `;
              if (clash.length > 0) {
                return yield* new AlreadyExists({ entity: "Die type", key: name });
              }
              if (input.code !== undefined) {
                const updated = yield* sql`
                  UPDATE die_types SET name = ${name}, updated_at = now()
                  WHERE code = ${input.code} RETURNING code
                `;
                if (updated.length === 0) {
                  return yield* new NotFound({ entity: "Die type", key: input.code });
                }
                return input.code;
              }
              const taken = new Set(
                (yield* sql`SELECT code FROM die_types`).map((r) => String(r.code)),
              );
              const base = codeFrom(name);
              let code = base;
              for (let n = 2; taken.has(code); n++) code = `${base}_${n}`;
              yield* sql`
                INSERT INTO die_types (code, name, sort_order)
                VALUES (${code}, ${name},
                        (SELECT coalesce(max(sort_order), 0) + 1 FROM die_types))
              `;
              return code;
            }),
          )
          .pipe(
            Effect.catchTag("SqlError", Effect.die),
            Effect.flatMap((code) => get(code).pipe(Effect.orDie)),
          );
      });

      const setRetired = Effect.fn("DieTypeRepo.setRetired")(function* (input: {
        readonly code: string;
        readonly retired: boolean;
      }) {
        const updated = yield* sql`
          UPDATE die_types
          SET retired_at = ${input.retired ? sql`coalesce(retired_at, now())` : sql`NULL`},
              updated_at = now()
          WHERE code = ${input.code} RETURNING code
        `.pipe(Effect.orDie);
        if (updated.length === 0) {
          return yield* new NotFound({ entity: "Die type", key: input.code });
        }
        return yield* get(input.code);
      });

      const reorder = Effect.fn("DieTypeRepo.reorder")(function* (codes: ReadonlyArray<string>) {
        const all = yield* list;
        const known = new Set(all.map((t) => t.code));
        if (
          new Set(codes).size !== codes.length ||
          codes.length !== all.length ||
          codes.some((c) => !known.has(c))
        ) {
          return yield* new ValidationFailed({
            message: "List every die type once to put them in order",
          });
        }
        yield* sql
          .withTransaction(
            Effect.forEach(
              codes,
              (code, i) =>
                sql`UPDATE die_types SET sort_order = ${i + 1}, updated_at = now() WHERE code = ${code}`,
              { discard: true },
            ),
          )
          .pipe(Effect.orDie);
        return yield* list;
      });

      return DieTypeRepo.of({ list, save, setRetired, reorder });
    }),
  );
}
