import {
  businessDate,
  PriceBook,
  type PriceBookBody,
  PriceBookVersion,
  ScheduledPriceBook,
  type UpsertPriceBookInput,
} from "@rl-one/domain";
import { unknownFlutes, unknownFlutesText } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { canonical } from "../shared/canonical.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { given, oneOr, requireAccount } from "../shared/sqlParts.ts";

/**
 * Board price books (docs/quoting.md, "Board"): one row per supplier list, its body kept as
 * the supplier prints it. Every update and restore first copies the book's current version
 * into `board_price_book_history`, so any change can be undone.
 *
 * Prices saved with a date to come wait in `board_price_book_scheduled`, so nothing prices from
 * them before their day; `applyDue` then makes them the book (`DuePrices`).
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

const scheduledSelect = `
  id, book_code AS "bookCode", effective_date::text AS "effectiveDate", currency, body, reason,
  created_at AS "createdAt", created_by AS "createdBy", updated_at AS "updatedAt"
`;

const bookSelect = `
  code, name, supplier_code AS "supplierCode", currency, effective_date::text AS "effectiveDate",
  body, active, starts_on::text AS "startsOn", updated_at AS "updatedAt", updated_by AS "updatedBy"
`;

const readBooks = rowsAs(PriceBook);
const readVersions = rowsAs(PriceBookVersion);
const readScheduled = rowsAs(ScheduledPriceBook);
const readFlutes = rowsOf({ code: Schema.String, boardFlutes: Schema.Array(Schema.String) });

export class PriceBookRepo extends Context.Service<PriceBookRepo>()(
  "rl-one/quoting/PriceBookRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const books = sql`SELECT ${sql.literal(bookSelect)} FROM board_price_books`;
      const waiting = sql`SELECT ${sql.literal(scheduledSelect)} FROM board_price_book_scheduled`;
      const versions = sql`
        SELECT id, book_code AS "bookCode", effective_date::text AS "effectiveDate", body, reason,
               created_at AS "createdAt", created_by AS "createdBy"
        FROM board_price_book_history`;

      const list = Effect.fn("PriceBookRepo.list")(function* (includeInactive: boolean) {
        return yield* sql`
          ${books} ${includeInactive ? sql`` : sql`WHERE active`} ORDER BY name, code
        `.pipe(readBooks);
      });

      const find = (code: string, lock = false) =>
        sql`${books} WHERE code = ${code} ${lock ? sql`FOR UPDATE` : sql``}`.pipe(readBooks);
      const found = (code: string, lock = false) =>
        find(code, lock).pipe(oneOr(notFound("PriceBook", code)));
      const get = Effect.fn("PriceBookRepo.get")((code: string) => found(code));

      /** Copies the book's current version into the history. */
      const keepVersion = (book: PriceBook, reason: string, actor: string | null) =>
        sql`
          INSERT INTO board_price_book_history (book_code, effective_date, body, reason, created_by)
          VALUES (${book.code}, ${book.effectiveDate}, ${JSON.stringify(book.body)}::jsonb,
                  ${reason}, ${actor})
        `.pipe(Effect.orDie);

      const stale = (code: string) =>
        invalidState(
          "PriceBook",
          code,
          "Someone else saved this price book while you were editing it, so yours was not saved",
        );

      /** Keeps `input`'s prices for their day, in place of the waiting ones they were edited from. */
      const schedule = Effect.fn("PriceBookRepo.schedule")(function* (
        input: UpsertPriceBookInput,
        effectiveDate: string,
        currency: string,
        actor: string | null,
      ) {
        const others = yield* sql`
          ${waiting} WHERE book_code = ${input.code} FOR UPDATE
        `.pipe(readScheduled);
        if (others.some((w) => w.effectiveDate === effectiveDate && w.id !== input.scheduledId)) {
          return yield* invalidState(
            "PriceBook",
            input.code,
            `Prices already wait for ${effectiveDate}: open those to change them, or pick another date`,
          );
        }
        const values = {
          effective_date: effectiveDate,
          currency,
          body: JSON.stringify(input.body),
          reason: input.reason?.trim() || "Price update",
          created_by: actor,
        };
        if (input.scheduledId === undefined) {
          yield* sql`
            INSERT INTO board_price_book_scheduled ${sql.insert({ ...values, book_code: input.code })}
          `;
        } else {
          yield* sql`
            UPDATE board_price_book_scheduled SET ${sql.update(values)}, updated_at = now()
            WHERE id = ${input.scheduledId}
          `;
        }
      });

      /** Creates or replaces a book; `actor` is the auth_user id stamped on it (null for imports). */
      const upsert = Effect.fn("PriceBookRepo.upsert")(function* (
        input: UpsertPriceBookInput,
        actor: string | null,
      ) {
        const name = input.name.trim();
        if (name === "") return yield* invalid("Enter a name for the price book.");
        const problem = priceBookProblem(input.body);
        if (problem) return yield* invalid(problem);
        const body = JSON.stringify(input.body);
        const { code, scheduledId, seenUpdatedAt } = input;
        const savedSince = (seen: { readonly updatedAt: Date }) =>
          seenUpdatedAt !== undefined && seenUpdatedAt.getTime() !== seen.updatedAt.getTime();
        const saving = Effect.gen(function* () {
          yield* requireAccount(sql, "supplierCode", input.supplierCode);
          const [existing] = yield* find(code, true);
          const flutes = yield* sql`SELECT code, board_flutes AS "boardFlutes" FROM flutes`.pipe(
            readFlutes,
          );
          const strange = unknownFlutesText(unknownFlutes(input.body, flutes, existing?.body));
          if (strange !== null) return yield* invalid(strange);
          const ahead =
            input.effectiveDate !== undefined && input.effectiveDate > businessDate()
              ? input.effectiveDate
              : null;
          if (scheduledId !== undefined) {
            const [edited] = yield* sql`
              ${waiting} WHERE id = ${scheduledId} AND book_code = ${code} FOR UPDATE
            `.pipe(readScheduled);
            // Put in, removed or saved by someone else since it was opened.
            if (!edited || savedSince(edited)) return yield* stale(code);
          }
          if (!existing) {
            yield* sql`
              INSERT INTO board_price_books
                (code, name, supplier_code, currency, effective_date, body, active, starts_on,
                 updated_by)
              VALUES (${code}, ${name}, ${input.supplierCode ?? null}, ${input.currency ?? "CAD"},
                      coalesce(${input.effectiveDate ?? null}::date, current_date),
                      ${body}::jsonb, ${ahead === null && (input.active ?? true)},
                      ${input.active === false ? null : ahead}, ${actor})
            `;
            return yield* get(code);
          }
          const supplierCode =
            input.supplierCode === undefined ? existing.supplierCode : input.supplierCode;
          const currency = input.currency ?? existing.currency;
          const active = input.active ?? existing.active;
          const toStart = existing.startsOn != null;
          // A date the book already has is not ahead of anything: its own prices change, as do
          // those of a book that has not started yet.
          if (
            !toStart &&
            ahead !== null &&
            (ahead !== existing.effectiveDate || scheduledId !== undefined)
          ) {
            if (scheduledId === undefined && savedSince(existing)) return yield* stale(code);
            yield* schedule(input, ahead, currency, actor);
            if (
              name !== existing.name ||
              supplierCode !== existing.supplierCode ||
              active !== existing.active
            ) {
              yield* sql`
                UPDATE board_price_books SET name = ${name}, supplier_code = ${supplierCode},
                  active = ${active}, updated_at = now(), updated_by = ${actor}
                WHERE code = ${code}
              `;
            }
            return yield* get(code);
          }
          // Still to start: on its new date, unless it is switched on or dated today by hand.
          const startsOn = toStart && !active ? ahead : null;
          const isActive = active || (toStart && startsOn === null);
          const effectiveDate = input.effectiveDate ?? existing.effectiveDate;
          // Waiting prices moved to today or before: they go in now.
          if (scheduledId !== undefined) {
            yield* sql`DELETE FROM board_price_book_scheduled WHERE id = ${scheduledId}`;
          }
          const unchanged =
            name === existing.name &&
            supplierCode === existing.supplierCode &&
            currency === existing.currency &&
            effectiveDate === existing.effectiveDate &&
            isActive === existing.active &&
            canonical(input.body) === canonical(existing.body);
          // Saving the same book again changes nothing and keeps no history.
          if (unchanged) return existing;
          if (scheduledId === undefined && savedSince(existing)) return yield* stale(code);
          yield* keepVersion(existing, input.reason?.trim() || "Updated", actor);
          yield* sql`
            UPDATE board_price_books SET
              name = ${name}, supplier_code = ${supplierCode}, currency = ${currency},
              effective_date = ${effectiveDate}, body = ${body}::jsonb, active = ${isActive},
              starts_on = ${startsOn}, updated_at = now(), updated_by = ${actor}
            WHERE code = ${code}
          `;
          return yield* get(code);
        });
        return yield* saving.pipe(atomic(sql), Effect.catchTag("NotFound", Effect.die));
      });

      const history = Effect.fn("PriceBookRepo.history")(function* (code: string) {
        yield* get(code);
        return yield* sql`
          ${versions} WHERE book_code = ${code} ORDER BY id DESC
        `.pipe(readVersions);
      });

      const restore = Effect.fn("PriceBookRepo.restore")(function* (
        code: string,
        versionId: number,
        actor: string | null,
      ) {
        const book = yield* found(code, true);
        const version = yield* sql`
          ${versions} WHERE id = ${versionId} AND book_code = ${code}
        `.pipe(readVersions, oneOr(notFound("PriceBookVersion", `${code} #${versionId}`)));
        yield* keepVersion(book, `Before restoring version #${versionId}`, actor);
        yield* sql`
          UPDATE board_price_books SET
            effective_date = ${version.effectiveDate},
            body = ${JSON.stringify(version.body)}::jsonb,
            updated_at = now(),
            updated_by = ${actor}
          WHERE code = ${code}
        `;
        return yield* get(code);
      }, atomic(sql));

      /** Prices waiting for their day, soonest first. */
      const scheduled = Effect.fn("PriceBookRepo.scheduled")(function* (code?: string) {
        return yield* sql`
          ${waiting} WHERE ${sql.and(given(code && sql`book_code = ${code}`))}
          ORDER BY effective_date, book_code
        `.pipe(readScheduled);
      });

      const cancelScheduled = Effect.fn("PriceBookRepo.cancelScheduled")(function* (id: number) {
        yield* sql`DELETE FROM board_price_book_scheduled WHERE id = ${id} RETURNING id`.pipe(
          Effect.orDie,
          oneOr(notFound("ScheduledPriceBook", id)),
        );
      });

      /** Puts in the prices whose day is `day` or earlier; how many books changed. */
      const applyDue = Effect.fn("PriceBookRepo.applyDue")(function* (day: string) {
        // Taken off the waiting list first, so two runs at once never put one in twice.
        const due = yield* sql`
          DELETE FROM board_price_book_scheduled WHERE effective_date <= ${day}::date
          RETURNING ${sql.literal(scheduledSelect)}
        `.pipe(readScheduled);
        const inOrder = [...due].sort((a, b) => (a.effectiveDate < b.effectiveDate ? -1 : 1));
        for (const next of inOrder) {
          const [book] = yield* find(next.bookCode, true);
          if (!book) continue;
          yield* keepVersion(
            book,
            `Before the prices of ${next.effectiveDate}: ${next.reason}`,
            next.createdBy,
          );
          yield* sql`
            UPDATE board_price_books SET
              effective_date = ${next.effectiveDate}, currency = ${next.currency},
              body = ${JSON.stringify(next.body)}::jsonb,
              updated_at = now(), updated_by = ${next.createdBy}
            WHERE code = ${next.bookCode}
          `;
        }
        const started = yield* sql`
          UPDATE board_price_books SET active = true, starts_on = NULL, updated_at = now()
          WHERE starts_on <= ${day}::date RETURNING code
        `;
        return due.length + started.length;
      }, atomic(sql));

      return { list, get, upsert, history, restore, scheduled, cancelScheduled, applyDue };
    }),
  },
) {
  static readonly layer = Layer.effect(PriceBookRepo, PriceBookRepo.make);
}
