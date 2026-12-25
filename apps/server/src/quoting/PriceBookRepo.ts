import {
  InvalidState,
  NotFound,
  PriceBook,
  type PriceBookBody,
  PriceBookVersion,
  UnknownReference,
  type UpsertPriceBookInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";

/**
 * Board price books (docs/quoting.md, "Board"): one row per supplier list, its body kept as
 * the supplier prints it. Every update and restore first copies the book's current version
 * into `board_price_book_history`, so any change can be undone.
 */

/** Business rules a schema cannot express; the first one broken, or null. */
export const priceBookProblem = (body: PriceBookBody): string | null => {
  const tierKeys = new Set<string>();
  for (const t of body.tiers) {
    if (t.key.trim() === "") return "Every price tier needs a key.";
    if (tierKeys.has(t.key)) return `Tier key ${t.key} is used twice.`;
    tierKeys.add(t.key);
  }
  for (let i = 1; i < body.tiers.length; i++) {
    if (body.tiers[i]!.minMsf <= body.tiers[i - 1]!.minMsf)
      return `Tiers must run from the smallest order up: ${body.tiers[i]!.label} starts at or below ${body.tiers[i - 1]!.label}.`;
  }
  const gradeIds = new Set<string>();
  for (const g of body.grades) {
    if (g.id.trim() === "") return `Grade ${g.label} needs an id.`;
    if (gradeIds.has(g.id)) return `Grade id ${g.id} is used twice.`;
    gradeIds.add(g.id);
    if (g.key.trim() === "") return `Grade ${g.label} needs a grade key.`;
    if (g.prices.length !== body.tiers.length)
      return `${g.label} has ${g.prices.length} prices but the book has ${body.tiers.length} tiers: give one price per tier (blank = price on request).`;
  }
  const adderIds = new Set<string>();
  for (const a of body.adders) {
    if (a.id.trim() === "") return `Adder ${a.label} needs an id.`;
    if (adderIds.has(a.id)) return `Adder id ${a.id} is used twice.`;
    adderIds.add(a.id);
  }
  const surchargeIds = new Set<string>();
  for (const s of body.surcharges) {
    if (surchargeIds.has(s.id)) return `Surcharge id ${s.id} is used twice.`;
    surchargeIds.add(s.id);
  }
  for (const s of body.setup)
    for (const k of s.tiers ?? [])
      if (!tierKeys.has(k))
        return `Set-up charge ${s.label} names tier ${k}, which the book lacks.`;
  return null;
};

/** JSON with sorted keys, to compare bodies whatever order their keys come in. */
const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : x,
  );

const bookSelect = `
  code, name, supplier_code AS "supplierCode", currency, effective_date::text AS "effectiveDate",
  body, active, updated_at AS "updatedAt", updated_by AS "updatedBy"
`;

export class PriceBookRepo extends Context.Service<
  PriceBookRepo,
  {
    readonly list: (includeInactive: boolean) => Effect.Effect<ReadonlyArray<PriceBook>>;
    readonly get: (code: string) => Effect.Effect<PriceBook, NotFound>;
    /** Creates or replaces a book; `actor` is the auth_user id stamped on it (null for imports). */
    readonly upsert: (
      input: UpsertPriceBookInput,
      actor: string | null,
    ) => Effect.Effect<PriceBook, InvalidState | UnknownReference | ValidationFailed>;
    readonly history: (code: string) => Effect.Effect<ReadonlyArray<PriceBookVersion>, NotFound>;
    readonly restore: (
      code: string,
      versionId: number,
      actor: string | null,
    ) => Effect.Effect<PriceBook, NotFound>;
  }
>()("rl-one/quoting/PriceBookRepo") {
  static readonly layer = Layer.effect(
    PriceBookRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decodeBooks = decodeRows(PriceBook);
      const decodeVersions = decodeRows(PriceBookVersion);

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      const list = Effect.fn("PriceBookRepo.list")(function* (includeInactive: boolean) {
        return yield* decodeBooks(sql`
          SELECT ${sql.literal(bookSelect)} FROM board_price_books
          WHERE ${includeInactive ? sql`true` : sql`active`}
          ORDER BY name, code
        `);
      });

      const find = (code: string, lock = false) =>
        decodeBooks(sql`
          SELECT ${sql.literal(bookSelect)} FROM board_price_books WHERE code = ${code}
          ${lock ? sql`FOR UPDATE` : sql``}
        `).pipe(Effect.map((rows) => rows[0]));

      const get = Effect.fn("PriceBookRepo.get")(function* (code: string) {
        const book = yield* find(code);
        if (!book) return yield* new NotFound({ entity: "PriceBook", key: code });
        return book;
      });

      /** Copies the book's current version into the history. */
      const keepVersion = (book: PriceBook, reason: string, actor: string | null) =>
        sql`
          INSERT INTO board_price_book_history (book_code, effective_date, body, reason, created_by)
          VALUES (${book.code}, ${book.effectiveDate}, ${JSON.stringify(book.body)}::jsonb,
                  ${reason}, ${actor})
        `.pipe(Effect.orDie);

      const upsert = Effect.fn("PriceBookRepo.upsert")(function* (
        input: UpsertPriceBookInput,
        actor: string | null,
      ) {
        const name = input.name.trim();
        if (name === "") {
          return yield* new ValidationFailed({ message: "Enter a name for the price book." });
        }
        const problem = priceBookProblem(input.body);
        if (problem) return yield* new ValidationFailed({ message: problem });
        const body = JSON.stringify(input.body);
        return yield* transaction(
          Effect.gen(function* () {
            if (input.supplierCode) {
              const found =
                yield* sql`SELECT 1 FROM suppliers WHERE code = ${input.supplierCode}`.pipe(
                  Effect.orDie,
                );
              if (found.length === 0)
                return yield* new UnknownReference({
                  field: "supplierCode",
                  value: input.supplierCode,
                });
            }
            const existing = yield* find(input.code, true);
            if (existing) {
              const next = {
                name,
                supplierCode:
                  input.supplierCode === undefined ? existing.supplierCode : input.supplierCode,
                currency: input.currency ?? existing.currency,
                effectiveDate: input.effectiveDate ?? existing.effectiveDate,
                active: input.active ?? existing.active,
              };
              const unchanged =
                next.name === existing.name &&
                next.supplierCode === existing.supplierCode &&
                next.currency === existing.currency &&
                next.effectiveDate === existing.effectiveDate &&
                next.active === existing.active &&
                canonical(input.body) === canonical(existing.body);
              // Saving the same book again changes nothing and keeps no history.
              if (unchanged) return existing;
              if (
                input.seenUpdatedAt !== undefined &&
                input.seenUpdatedAt.getTime() !== existing.updatedAt.getTime()
              ) {
                return yield* new InvalidState({
                  entity: "PriceBook",
                  key: input.code,
                  message:
                    "Someone else saved this price book while you were editing it, so yours was not saved",
                });
              }
              yield* keepVersion(existing, input.reason?.trim() || "Updated", actor);
              yield* sql`
                UPDATE board_price_books SET
                  name = ${next.name},
                  supplier_code = ${next.supplierCode},
                  currency = ${next.currency},
                  effective_date = ${next.effectiveDate},
                  body = ${body}::jsonb,
                  active = ${next.active},
                  updated_at = now(),
                  updated_by = ${actor}
                WHERE code = ${input.code}
              `.pipe(Effect.orDie);
            } else {
              yield* sql`
                INSERT INTO board_price_books
                  (code, name, supplier_code, currency, effective_date, body, active, updated_by)
                VALUES (${input.code}, ${name}, ${input.supplierCode ?? null},
                        ${input.currency ?? "CAD"},
                        coalesce(${input.effectiveDate ?? null}::date, current_date),
                        ${body}::jsonb, ${input.active ?? true}, ${actor})
              `.pipe(Effect.orDie);
            }
            return (yield* find(input.code))!;
          }),
        );
      });

      const history = Effect.fn("PriceBookRepo.history")(function* (code: string) {
        yield* get(code);
        return yield* decodeVersions(sql`
          SELECT id, book_code AS "bookCode", effective_date::text AS "effectiveDate", body, reason,
                 created_at AS "createdAt", created_by AS "createdBy"
          FROM board_price_book_history WHERE book_code = ${code}
          ORDER BY id DESC
        `);
      });

      const restore = Effect.fn("PriceBookRepo.restore")(function* (
        code: string,
        versionId: number,
        actor: string | null,
      ) {
        return yield* transaction(
          Effect.gen(function* () {
            const book = yield* find(code, true);
            if (!book) return yield* new NotFound({ entity: "PriceBook", key: code });
            const [version] = yield* decodeVersions(sql`
              SELECT id, book_code AS "bookCode", effective_date::text AS "effectiveDate", body,
                     reason, created_at AS "createdAt", created_by AS "createdBy"
              FROM board_price_book_history WHERE id = ${versionId} AND book_code = ${code}
            `);
            if (!version)
              return yield* new NotFound({
                entity: "PriceBookVersion",
                key: `${code} #${versionId}`,
              });
            yield* keepVersion(book, `Before restoring version #${versionId}`, actor);
            yield* sql`
              UPDATE board_price_books SET
                effective_date = ${version.effectiveDate},
                body = ${JSON.stringify(version.body)}::jsonb,
                updated_at = now(),
                updated_by = ${actor}
              WHERE code = ${code}
            `.pipe(Effect.orDie);
            return (yield* find(code))!;
          }),
        );
      });

      return PriceBookRepo.of({ list, get, upsert, history, restore });
    }),
  );
}
