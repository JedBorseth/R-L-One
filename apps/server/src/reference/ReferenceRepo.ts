import {
  type ChargeTypeAttributes,
  NotFound,
  NumberSequence,
  ReferenceCode,
  type ReferenceCodeKind,
  type ReferenceCodeUse,
  referenceAttributesSchema,
  singleDefaultKinds,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { canonical } from "../shared/canonical.ts";
import { codeUses } from "./codeUses.ts";

const decodeCodes = Schema.decodeUnknownEffect(Schema.Array(ReferenceCode));
const decodeSequences = Schema.decodeUnknownEffect(Schema.Array(NumberSequence));

/** The words a single-default kind's messages use. */
const kindNoun: Partial<Record<ReferenceCodeKind, string>> = {
  warehouse: "warehouse",
  cost_centre: "cost centre",
  income_account: "income account",
};

/** Code-valued attributes checked against the active codes of another kind. */
const codeAttributes: Partial<
  Record<
    ReferenceCodeKind,
    ReadonlyArray<readonly [key: string, kind: ReferenceCodeKind, noun: string]>
  >
> = {
  delivery_code: [["priceUnit", "unit", "unit"]],
  zone: [["priceUnit", "unit", "unit"]],
  cost_centre: [["locationCode", "location", "stock location"]],
  charge_type: [
    ["incomeAccount", "income_account", "income account"],
    ["priceUnit", "unit", "unit"],
    ["taxCode", "tax_code", "tax code"],
  ],
};

/** List paging: `limit` defaults to 100 and is capped at 500. */
export interface ListReferenceCodesInput {
  readonly kind: ReferenceCodeKind;
  readonly includeInactive?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

export interface UpsertReferenceCodeInput {
  readonly kind: ReferenceCodeKind;
  readonly code: string;
  /** Refused when the table has the code already. */
  readonly create?: boolean;
  readonly description?: string;
  readonly attributes?: { readonly [key: string]: unknown };
  /** What the form opened with: an attribute not changed since keeps what is saved now. */
  readonly seenAttributes?: { readonly [key: string]: unknown };
  readonly sortOrder?: number;
}

/** `stored` with the attributes that differ between `seen` and `next`, removed ones too. */
const changedSince = (
  seen: { readonly [key: string]: unknown },
  next: { readonly [key: string]: unknown },
  stored: { readonly [key: string]: unknown },
) => {
  const out: Record<string, unknown> = { ...stored };
  for (const key of new Set([...Object.keys(seen), ...Object.keys(next)])) {
    if (canonical(seen[key]) === canonical(next[key])) continue;
    if (key in next) out[key] = next[key];
    else delete out[key];
  }
  return out;
};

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
    /** What still uses a code, most first. */
    readonly uses: (
      kind: ReferenceCodeKind,
      code: string,
    ) => Effect.Effect<ReadonlyArray<ReferenceCodeUse>>;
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

      /**
       * A single-default kind with active codes but no default gets one: the first active code
       * by sort order. Run after any change that could leave it without.
       */
      const keepADefault = (kind: ReferenceCodeKind) =>
        sql`
          UPDATE reference_codes
          SET attributes = attributes || '{"isDefault": true}', updated_at = now()
          WHERE kind = ${kind}
            AND code = (SELECT code FROM reference_codes
                        WHERE kind = ${kind} AND active ORDER BY sort_order, code LIMIT 1)
            AND NOT EXISTS (SELECT 1 FROM reference_codes
                            WHERE kind = ${kind} AND active AND attributes @> '{"isDefault": true}')
        `.pipe(Effect.orDie);

      /**
       * Serialises changes to one single-default kind until the transaction ends. Without it,
       * two codes saved at once (the seed saves codes concurrently) each see no default, each
       * mark themselves, and the second commit breaks the one-default index.
       */
      const lockDefaults = (kind: ReferenceCodeKind) =>
        singleDefaultKinds.includes(kind)
          ? sql`SELECT pg_advisory_xact_lock(hashtext(${`reference_codes.default.${kind}`}))`.pipe(
              Effect.asVoid,
              Effect.orDie,
            )
          : Effect.void;

      const list = Effect.fn("ReferenceRepo.list")(function* (input: ListReferenceCodesInput) {
        return yield* sql`
          SELECT ${columns} FROM reference_codes
          WHERE kind = ${input.kind} AND (${input.includeInactive ?? false} OR active)
          ORDER BY sort_order, code
          ${input.limit === undefined ? sql`` : sql`LIMIT ${Math.min(input.limit, 500)}`}
          OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeCodes), Effect.orDie);
      });

      const upsert = Effect.fn("ReferenceRepo.upsert")(
        function* (input: UpsertReferenceCodeInput) {
          yield* lockDefaults(input.kind);
          const existing = yield* sql`
            SELECT attributes, active FROM reference_codes
            WHERE kind = ${input.kind} AND code = ${input.code}
            FOR UPDATE
          `.pipe(Effect.orDie);
          if (input.create && existing.length > 0) {
            return yield* new ValidationFailed({
              message: `${input.code} is already in this table${existing[0]!.active === true ? "" : ", retired"}: nothing was changed. Use Edit on its row to change it.`,
            });
          }
          if (existing.length === 0) {
            const [twin] = yield* sql<{ code: string }>`
              SELECT code FROM reference_codes
              WHERE kind = ${input.kind} AND lower(code) = lower(${input.code})
            `;
            if (twin) {
              return yield* new ValidationFailed({
                message: `${input.code} is already in this table as ${twin.code}: change that one.`,
              });
            }
          }
          const stored = (existing[0]?.attributes as { [key: string]: unknown } | undefined) ?? {};
          const attributes =
            input.attributes === undefined
              ? stored
              : existing.length === 0 || input.seenAttributes === undefined
                ? input.attributes
                : changedSince(input.seenAttributes, input.attributes, stored);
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
          const values: Record<string, unknown> = { ...(checked as object) };
          for (const [key, kind, noun] of codeAttributes[input.kind] ?? []) {
            const value = values[key];
            if (typeof value !== "string") continue;
            const found = yield* sql`
              SELECT 1 AS ok FROM reference_codes WHERE kind = ${kind} AND code = ${value} AND active
            `.pipe(Effect.orDie);
            if (found.length === 0) {
              return yield* new ValidationFailed({
                message: `${value} is not an active ${noun} code.`,
              });
            }
          }
          // A customer location names a customer that exists.
          if (input.kind === "location" && typeof values.customerCode === "string") {
            const found = yield* sql`
              SELECT 1 AS ok FROM customers WHERE code = ${values.customerCode}
            `.pipe(Effect.orDie);
            if (found.length === 0) {
              return yield* new ValidationFailed({
                message: `${values.customerCode} is not a customer account.`,
              });
            }
          }
          const singleDefault = singleDefaultKinds.includes(input.kind);
          const wasDefault =
            singleDefault &&
            (existing[0]?.attributes as { isDefault?: unknown } | undefined)?.isDefault === true;
          // Only `isDefault: true` is stored, so the unique index can see it.
          if (singleDefault && values.isDefault !== true) delete values.isDefault;
          if (wasDefault && values.isDefault !== true) {
            const noun = kindNoun[input.kind];
            return yield* new ValidationFailed({
              message: `${input.code} is the default ${noun}: make another ${noun} the default instead.`,
            });
          }
          // At most one CRM task type is the initial default task; only `true` is stored.
          if (input.kind === "crm_task_type") {
            if (values.defaultTask !== true) delete values.defaultTask;
            else {
              yield* sql`
                UPDATE reference_codes
                SET attributes = attributes - 'defaultTask', updated_at = now()
                WHERE kind = 'crm_task_type' AND code <> ${input.code}
                  AND attributes ? 'defaultTask'
              `.pipe(Effect.orDie);
            }
          }
          // One charge item has each kind of quote charge: it moves here from the one that had it.
          if (input.kind === "charge_type") {
            if (values.noCommission !== true) delete values.noCommission;
            const kinds = (checked as ChargeTypeAttributes).quoteCharges ?? [];
            if (kinds.length === 0) delete values.quoteCharges;
            for (const kind of new Set(kinds)) {
              yield* sql`
                UPDATE reference_codes
                SET attributes = CASE WHEN attributes -> 'quoteCharges' = ${JSON.stringify([kind])}::jsonb
                                      THEN attributes - 'quoteCharges'
                                      ELSE jsonb_set(attributes, '{quoteCharges}',
                                                     (attributes -> 'quoteCharges') - ${kind}::text)
                                 END,
                    updated_at = now()
                WHERE kind = 'charge_type' AND code <> ${input.code}
                  AND attributes -> 'quoteCharges' ? ${kind}
              `.pipe(Effect.orDie);
            }
          }
          if (values.isDefault === true) {
            yield* sql`
              UPDATE reference_codes
              SET attributes = attributes - 'isDefault', updated_at = now()
              WHERE kind = ${input.kind} AND code <> ${input.code} AND attributes ? 'isDefault'
            `.pipe(Effect.orDie);
          }
          const json = JSON.stringify(values);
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
          if (singleDefault) yield* keepADefault(input.kind);
          return (yield* find(input.kind, input.code))!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const setActive = Effect.fn("ReferenceRepo.setActive")(
        function* (kind: ReferenceCodeKind, code: string, active: boolean) {
          yield* lockDefaults(kind);
          // A retired code can't stay the default: the flag moves to the next active code.
          yield* sql`
            UPDATE reference_codes
            SET active = ${active},
                attributes = CASE WHEN ${active} THEN attributes ELSE attributes - 'isDefault' END,
                updated_at = now()
            WHERE kind = ${kind} AND code = ${code}
          `.pipe(Effect.orDie);
          if (singleDefaultKinds.includes(kind)) yield* keepADefault(kind);
          const row = yield* find(kind, code);
          if (!row) {
            return yield* new NotFound({ entity: "ReferenceCode", key: `${kind}/${code}` });
          }
          return row;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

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
          // Every document takes a number, so the table isn't recorded: only this, by hand, is.
          if (nextValue !== current.nextValue)
            yield* sql`
              SELECT note_change('number_sequences', ${name}, 'update', 'number_sequences', ${name},
                                 ${name}, jsonb_build_object('next_value', jsonb_build_array(
                                   ${current.nextValue}::int, ${nextValue}::int)))
            `.pipe(Effect.orDie);
          return new NumberSequence({ name, nextValue, maxValue: current.maxValue });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return ReferenceRepo.of({
        list,
        get: find,
        upsert,
        setActive,
        uses: codeUses(sql),
        listSequences,
        setSequence,
      });
    }),
  );
}
