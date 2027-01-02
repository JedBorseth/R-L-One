import {
  type ChargeTypeAttributes,
  NumberSequence,
  ReferenceCode,
  type ReferenceCodeKind,
  type ReferenceRpcs,
  referenceAttributesSchema,
  singleDefaultKinds,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { canonical } from "../shared/canonical.ts";
import type { Payloads } from "../shared/payload.ts";
import { invalid, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";
import { codeUses } from "./codeUses.ts";

const readCodes = rowsAs(ReferenceCode);
const readSaved = rowsOf({
  attributes: Schema.Record(Schema.String, Schema.Unknown),
  active: Schema.Boolean,
});
const readSequences = rowsAs(NumberSequence);

/** The words a single-default kind's messages use. */
const kindNoun: Partial<Record<ReferenceCodeKind, string>> = {
  warehouse: "warehouse",
  cost_centre: "cost centre",
  income_account: "income account",
};

/** The attribute only one code of a kind has at a time: its default, or the initial CRM task. */
const soleMark = (kind: ReferenceCodeKind) =>
  singleDefaultKinds.includes(kind)
    ? "isDefault"
    : kind === "crm_task_type"
      ? "defaultTask"
      : undefined;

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

type Call = Payloads<typeof ReferenceRpcs>;
type Attributes = { readonly [key: string]: unknown };

/** `stored` with the attributes that differ between `seen` and `next`, removed ones too. */
const changedSince = (seen: Attributes, next: Attributes, stored: Attributes) => {
  const out: Record<string, unknown> = { ...stored };
  for (const key of new Set([...Object.keys(seen), ...Object.keys(next)])) {
    if (canonical(seen[key]) === canonical(next[key])) continue;
    if (key in next) out[key] = next[key];
    else delete out[key];
  }
  return out;
};

/** Reference code tables and document number sequences. */
export class ReferenceRepo extends Context.Service<ReferenceRepo>()("rl-one/ReferenceRepo", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const columns = sql`kind, code, description, attributes, sort_order AS "sortOrder", active,
        created_at AS "createdAt", updated_at AS "updatedAt"`;

    const find = (kind: ReferenceCodeKind, code: string) =>
      sql`SELECT ${columns} FROM reference_codes WHERE kind = ${kind} AND code = ${code}`.pipe(
        readCodes,
      );

    /**
     * A single-default kind with active codes but no default gets one: the first active code
     * by sort order. Run after any change that could leave it without.
     */
    const keepADefault = Effect.fnUntraced(function* (kind: ReferenceCodeKind) {
      if (!singleDefaultKinds.includes(kind)) return;
      yield* sql`
          UPDATE reference_codes
          SET attributes = attributes || '{"isDefault": true}', updated_at = now()
          WHERE kind = ${kind}
            AND code = (SELECT code FROM reference_codes
                        WHERE kind = ${kind} AND active ORDER BY sort_order, code LIMIT 1)
            AND NOT EXISTS (SELECT 1 FROM reference_codes
                            WHERE kind = ${kind} AND active AND attributes @> '{"isDefault": true}')
        `;
    });

    /**
     * Serialises changes to one single-default kind until the transaction ends. Without it,
     * two codes saved at once (the seed saves codes concurrently) each see no default, each
     * mark themselves, and the second commit breaks the one-default index.
     */
    const lockDefaults = Effect.fnUntraced(function* (kind: ReferenceCodeKind) {
      if (!singleDefaultKinds.includes(kind)) return;
      yield* sql`SELECT pg_advisory_xact_lock(hashtext(${`reference_codes.default.${kind}`}))`;
    });

    const list = Effect.fn("ReferenceRepo.list")(function* (input: Call["listReferenceCodes"]) {
      return yield* sql`
          SELECT ${columns} FROM reference_codes
          WHERE kind = ${input.kind} AND (${input.includeInactive ?? false} OR active)
          ORDER BY sort_order, code
          ${input.limit === undefined ? sql`` : sql`LIMIT ${Math.min(input.limit, 500)}`}
          OFFSET ${input.offset ?? 0}
        `.pipe(readCodes);
    });

    const upsert = Effect.fn("ReferenceRepo.upsert")(function* (
      input: Call["upsertReferenceCode"],
    ) {
      const { kind, code } = input;
      yield* lockDefaults(kind);
      const [existing] = yield* sql`
            SELECT attributes, active FROM reference_codes
            WHERE kind = ${kind} AND code = ${code}
            FOR UPDATE
          `.pipe(readSaved);
      if (existing === undefined) {
        const [twin] = yield* sql<{ code: string }>`
              SELECT code FROM reference_codes
              WHERE kind = ${kind} AND lower(code) = lower(${code})
            `;
        if (twin) {
          return yield* invalid(
            `${code} is already in this table as ${twin.code}: change that one.`,
          );
        }
      } else if (input.create) {
        return yield* invalid(
          `${code} is already in this table${existing.active ? "" : ", retired"}: nothing was changed. Use Edit on its row to change it.`,
        );
      }
      const stored = existing?.attributes ?? {};
      const given = input.attributes ?? stored;
      const attributes =
        existing && input.seenAttributes
          ? changedSince(input.seenAttributes, given, stored)
          : given;
      // Each kind with typed attributes is checked against its schema; unknown keys fail
      // too, so a misspelt attribute is not silently dropped.
      const values: Record<string, unknown> = {
        ...(yield* Schema.decodeUnknownEffect(referenceAttributesSchema(kind))(attributes, {
          onExcessProperty: "error",
        }).pipe(
          Effect.mapError((error) =>
            invalid(`Attributes do not fit a ${kind} code: ${error.message}`),
          ),
        )),
      };
      for (const [key, ofKind, noun] of codeAttributes[kind] ?? []) {
        const value = values[key];
        if (typeof value !== "string") continue;
        const found = yield* sql`
              SELECT 1 AS ok FROM reference_codes WHERE kind = ${ofKind} AND code = ${value} AND active
            `;
        if (found.length === 0) return yield* invalid(`${value} is not an active ${noun} code.`);
      }
      // A customer location names a customer that exists.
      if (kind === "location" && typeof values.customerCode === "string") {
        const found = yield* sql`SELECT 1 AS ok FROM customers WHERE code = ${values.customerCode}`;
        if (found.length === 0) {
          return yield* invalid(`${values.customerCode} is not a customer account.`);
        }
      }
      // Only `true` is stored, so the unique index can see it.
      const mark = soleMark(kind);
      if (mark && values[mark] !== true) delete values[mark];
      if (mark === "isDefault" && stored.isDefault === true && !values.isDefault) {
        const noun = kindNoun[kind];
        return yield* invalid(
          `${code} is the default ${noun}: make another ${noun} the default instead.`,
        );
      }
      // One charge item has each kind of quote charge: it moves here from the one that had it.
      if (kind === "charge_type") {
        if (values.noCommission !== true) delete values.noCommission;
        const charges = (values as ChargeTypeAttributes).quoteCharges ?? [];
        if (charges.length === 0) delete values.quoteCharges;
        for (const charge of new Set(charges)) {
          yield* sql`
                UPDATE reference_codes
                SET attributes = CASE WHEN attributes -> 'quoteCharges' = ${JSON.stringify([charge])}::jsonb
                                      THEN attributes - 'quoteCharges'
                                      ELSE jsonb_set(attributes, '{quoteCharges}',
                                                     (attributes -> 'quoteCharges') - ${charge}::text)
                                 END,
                    updated_at = now()
                WHERE kind = 'charge_type' AND code <> ${code}
                  AND attributes -> 'quoteCharges' ? ${charge}
              `;
        }
      }
      if (mark && values[mark]) {
        yield* sql`
              UPDATE reference_codes
              SET attributes = attributes - ${mark}::text, updated_at = now()
              WHERE kind = ${kind} AND code <> ${code} AND attributes ? ${mark}
            `;
      }
      const json = JSON.stringify(values);
      yield* existing === undefined
        ? sql`
              INSERT INTO reference_codes (kind, code, description, attributes, sort_order)
              VALUES (${kind}, ${code}, ${input.description ?? ""}, ${json}::jsonb,
                      ${input.sortOrder ?? 0})
            `
        : sql`
              UPDATE reference_codes
              SET description = coalesce(${input.description ?? null}, description),
                  attributes = ${json}::jsonb,
                  sort_order = coalesce(${input.sortOrder ?? null}::integer, sort_order),
                  updated_at = now()
              WHERE kind = ${kind} AND code = ${code}
            `;
      yield* keepADefault(kind);
      const [saved] = yield* find(kind, code);
      return saved!;
    }, atomic(sql));

    const setActive = Effect.fn("ReferenceRepo.setActive")(function* (
      kind: ReferenceCodeKind,
      code: string,
      active: boolean,
    ) {
      yield* lockDefaults(kind);
      // A retired code can't stay the default: the flag moves to the next active code.
      yield* sql`
            UPDATE reference_codes
            SET active = ${active},
                attributes = CASE WHEN ${active} THEN attributes ELSE attributes - 'isDefault' END,
                updated_at = now()
            WHERE kind = ${kind} AND code = ${code}
          `;
      yield* keepADefault(kind);
      return yield* find(kind, code).pipe(oneOr(notFound("ReferenceCode", `${kind}/${code}`)));
    }, atomic(sql));

    const listSequences = sql`
        SELECT name, next_value AS "nextValue", max_value AS "maxValue"
        FROM number_sequences ORDER BY next_value
      `.pipe(readSequences, Effect.withSpan("ReferenceRepo.listSequences"));

    const setSequence = Effect.fn("ReferenceRepo.setSequence")(function* (
      name: string,
      nextValue: number,
    ) {
      const current = yield* sql`
            SELECT name, next_value AS "nextValue", max_value AS "maxValue"
            FROM number_sequences
            WHERE name = ${name}
            FOR UPDATE
          `.pipe(readSequences, oneOr(notFound("NumberSequence", name)));
      if (nextValue < current.nextValue) {
        return yield* invalid(
          `Sequence ${name} is at ${current.nextValue}; it can be raised but never lowered`,
        );
      }
      if (current.maxValue !== null && nextValue > current.maxValue + 1) {
        return yield* invalid(
          `Sequence ${name} ends at ${current.maxValue}, so it cannot continue from ${nextValue}`,
        );
      }
      yield* sql`UPDATE number_sequences SET next_value = ${nextValue} WHERE name = ${name}`;
      // Every document takes a number, so the table isn't recorded: only this, by hand, is.
      if (nextValue !== current.nextValue)
        yield* sql`
              SELECT note_change('number_sequences', ${name}, 'update', 'number_sequences', ${name},
                                 ${name}, jsonb_build_object('next_value', jsonb_build_array(
                                   ${current.nextValue}::int, ${nextValue}::int)))
            `;
      return new NumberSequence({ ...current, nextValue });
    }, atomic(sql));

    return {
      list,
      /** One code, active or not; undefined when there is none. */
      get: (kind: ReferenceCodeKind, code: string) => Effect.map(find(kind, code), ([row]) => row),
      upsert,
      setActive,
      /** What still uses a code, most first. */
      uses: codeUses(sql),
      listSequences,
      setSequence,
    };
  }),
}) {
  static readonly layer = Layer.effect(ReferenceRepo, ReferenceRepo.make);
}
