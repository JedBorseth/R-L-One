import {
  NotFound,
  NumberSequence,
  ReferenceCode,
  type ReferenceCodeKind,
  referenceAttributesSchema,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeCodes = Schema.decodeUnknownEffect(Schema.Array(ReferenceCode));
const decodeSequences = Schema.decodeUnknownEffect(Schema.Array(NumberSequence));

/** List paging: `limit` defaults to 100 and is capped at 500. */
const pageOf = (input: { readonly limit?: number; readonly offset?: number }) => ({
  limit: Math.min(input.limit ?? 100, 500),
  offset: input.offset ?? 0,
});

export interface ListReferenceCodesInput {
  readonly kind: ReferenceCodeKind;
  readonly includeInactive?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

export interface UpsertReferenceCodeInput {
  readonly kind: ReferenceCodeKind;
  readonly code: string;
  readonly description?: string;
  readonly attributes?: { readonly [key: string]: unknown };
  readonly sortOrder?: number;
}

/** Reference code tables and document number sequences. */
export class ReferenceRepo extends Context.Service<
  ReferenceRepo,
  {
    readonly list: (input: ListReferenceCodesInput) => Effect.Effect<ReadonlyArray<ReferenceCode>>;
    /** One code, active or not; undefined when there is none. */
    readonly get: (
      kind: ReferenceCodeKind,
      code: string,
    ) => Effect.Effect<ReferenceCode | undefined>;
    readonly upsert: (
      input: UpsertReferenceCodeInput,
    ) => Effect.Effect<ReferenceCode, ValidationFailed>;
    readonly setActive: (
      kind: ReferenceCodeKind,
      code: string,
      active: boolean,
    ) => Effect.Effect<ReferenceCode, NotFound>;
    readonly listSequences: Effect.Effect<ReadonlyArray<NumberSequence>>;
    readonly setSequence: (
      name: string,
      nextValue: number,
    ) => Effect.Effect<NumberSequence, NotFound | ValidationFailed>;
  }
>()("rl-one/ReferenceRepo") {
  static readonly layer = Layer.effect(
    ReferenceRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const columns = sql`kind, code, description, attributes, sort_order AS "sortOrder", active,
        created_at AS "createdAt", updated_at AS "updatedAt"`;

      const find = (kind: ReferenceCodeKind, code: string) =>
        sql`SELECT ${columns} FROM reference_codes WHERE kind = ${kind} AND code = ${code}`.pipe(
          Effect.flatMap(decodeCodes),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      const list = Effect.fn("ReferenceRepo.list")(function* (input: ListReferenceCodesInput) {
        const { limit, offset } = pageOf(input);
        return yield* sql`
          SELECT ${columns} FROM reference_codes
          WHERE kind = ${input.kind} AND (${input.includeInactive ?? false} OR active)
          ORDER BY sort_order, code
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeCodes), Effect.orDie);
      });

      const upsert = Effect.fn("ReferenceRepo.upsert")(
        function* (input: UpsertReferenceCodeInput) {
          const existing = yield* sql`
            SELECT attributes FROM reference_codes
            WHERE kind = ${input.kind} AND code = ${input.code}
            FOR UPDATE
          `.pipe(Effect.orDie);
          const attributes =
            input.attributes ?? (existing[0]?.attributes as object | undefined) ?? {};
          // Each kind with typed attributes is checked against its schema; unknown keys fail
          // too, so a misspelt attribute is not silently dropped.
          const checked = yield* Schema.decodeUnknownEffect(referenceAttributesSchema(input.kind))(
            attributes,
            { onExcessProperty: "error" },
          ).pipe(
            Effect.mapError(
              (error) =>
                new ValidationFailed({
                  message: `Attributes do not fit a ${input.kind} code: ${error.message}`,
                }),
            ),
          );
          const json = JSON.stringify(checked);
          if (existing.length === 0) {
            yield* sql`
              INSERT INTO reference_codes (kind, code, description, attributes, sort_order)
              VALUES (${input.kind}, ${input.code}, ${input.description ?? ""}, ${json}::jsonb,
                      ${input.sortOrder ?? 0})
            `.pipe(Effect.orDie);
          } else {
            yield* sql`
              UPDATE reference_codes
              SET description = coalesce(${input.description ?? null}, description),
                  attributes = ${json}::jsonb,
                  sort_order = coalesce(${input.sortOrder ?? null}::integer, sort_order),
                  updated_at = now()
              WHERE kind = ${input.kind} AND code = ${input.code}
            `.pipe(Effect.orDie);
          }
          return (yield* find(input.kind, input.code))!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const setActive = Effect.fn("ReferenceRepo.setActive")(function* (
        kind: ReferenceCodeKind,
        code: string,
        active: boolean,
      ) {
        yield* sql`
          UPDATE reference_codes SET active = ${active}, updated_at = now()
          WHERE kind = ${kind} AND code = ${code}
        `.pipe(Effect.orDie);
        const row = yield* find(kind, code);
        if (!row) return yield* new NotFound({ entity: "ReferenceCode", key: `${kind}/${code}` });
        return row;
      });

      const listSequences = sql`
        SELECT name, next_value AS "nextValue", max_value AS "maxValue"
        FROM number_sequences ORDER BY next_value
      `.pipe(
        Effect.flatMap(decodeSequences),
        Effect.orDie,
        Effect.withSpan("ReferenceRepo.listSequences"),
      );

      const setSequence = Effect.fn("ReferenceRepo.setSequence")(
        function* (name: string, nextValue: number) {
          const rows = yield* sql`
            SELECT name, next_value AS "nextValue", max_value AS "maxValue"
            FROM number_sequences
            WHERE name = ${name}
            FOR UPDATE
          `.pipe(Effect.flatMap(decodeSequences), Effect.orDie);
          const [current] = rows;
          if (!current) return yield* new NotFound({ entity: "NumberSequence", key: name });
          if (nextValue < current.nextValue) {
            return yield* new ValidationFailed({
              message: `Sequence ${name} is at ${current.nextValue}; it can be raised but never lowered`,
            });
          }
          if (current.maxValue !== null && nextValue > current.maxValue + 1) {
            return yield* new ValidationFailed({
              message: `Sequence ${name} ends at ${current.maxValue}, so it cannot continue from ${nextValue}`,
            });
          }
          yield* sql`UPDATE number_sequences SET next_value = ${nextValue} WHERE name = ${name}`.pipe(
            Effect.orDie,
          );
          return new NumberSequence({ name, nextValue, maxValue: current.maxValue });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return ReferenceRepo.of({ list, get: find, upsert, setActive, listSequences, setSequence });
    }),
  );
}
