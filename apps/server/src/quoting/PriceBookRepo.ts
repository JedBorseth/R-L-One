import {
  businessDate,
  InvalidState,
  NotFound,
  PriceBook,
  type PriceBookBody,
  PriceBookVersion,
  ScheduledPriceBook,
  UnknownReference,
  type UpsertPriceBookInput,
  ValidationFailed,
} from "@rl-one/domain";
import { unknownFlutes, unknownFlutesText } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";
import { canonical } from "../shared/canonical.ts";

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
    /** Prices waiting for their day, soonest first. */
    readonly scheduled: (code?: string) => Effect.Effect<ReadonlyArray<ScheduledPriceBook>>;
    readonly cancelScheduled: (id: number) => Effect.Effect<void, NotFound>;
    /** Puts in the prices whose day is `day` or earlier; how many books changed. */
    readonly applyDue: (day: string) => Effect.Effect<number>;
  }
>()("rl-one/quoting/PriceBookRepo") {
  static readonly layer = Layer.effect(
    PriceBookRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decodeBooks = decodeRows(PriceBook);
      const decodeVersions = decodeRows(PriceBookVersion);
      const decodeScheduled = decodeRows(ScheduledPriceBook);
      const decodeFlutes = decodeRows(
        Schema.Struct({ code: Schema.String, boardFlutes: Schema.Array(Schema.String) }),
      );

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

      const stale = (code: string) =>
        new InvalidState({
          entity: "PriceBook",
          key: code,
          message:
            "Someone else saved this price book while you were editing it, so yours was not saved",
        });

      /** Keeps `input`'s prices for their day, in place of the waiting ones they were edited from. */
      const schedule = Effect.fn("PriceBookRepo.schedule")(function* (
        input: UpsertPriceBookInput,
        what: { readonly effectiveDate: string; readonly currency: string },
        actor: string | null,
      ) {
        const waiting = yield* decodeScheduled(sql`
          SELECT ${sql.literal(scheduledSelect)} FROM board_price_book_scheduled
          WHERE book_code = ${input.code} FOR UPDATE
        `);
        const other = waiting.find(
          (w) => w.effectiveDate === what.effectiveDate && w.id !== input.scheduledId,
        );
        if (other) {
          return yield* new InvalidState({
            entity: "PriceBook",
            key: input.code,
            message: `Prices already wait for ${what.effectiveDate}: open those to change them, or pick another date`,
          });
        }
        const values = {
          effective_date: what.effectiveDate,
          currency: what.currency,
          body: JSON.stringify(input.body),
          reason: input.reason?.trim() || "Price update",
          created_by: actor,
        };
        if (input.scheduledId === undefined) {
          yield* sql`
            INSERT INTO board_price_book_scheduled ${sql.insert({
              ...values,
              book_code: input.code,
            })}
          `.pipe(Effect.orDie);
        } else {
          yield* sql`
            UPDATE board_price_book_scheduled SET ${sql.update(values)}, updated_at = now()
            WHERE id = ${input.scheduledId}
          `.pipe(Effect.orDie);
        }
      });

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
            const flutes = yield* decodeFlutes(
              sql`SELECT code, board_flutes AS "boardFlutes" FROM flutes`,
            );
            const strange = unknownFlutesText(unknownFlutes(input.body, flutes, existing?.body));
            if (strange !== null) return yield* new ValidationFailed({ message: strange });
            const ahead =
              input.effectiveDate !== undefined && input.effectiveDate > businessDate()
                ? input.effectiveDate
                : null;
            if (input.scheduledId !== undefined) {
              const [edited] = yield* decodeScheduled(sql`
                SELECT ${sql.literal(scheduledSelect)} FROM board_price_book_scheduled
                WHERE id = ${input.scheduledId} AND book_code = ${input.code} FOR UPDATE
              `);
              // Put in, removed or saved by someone else since it was opened.
              if (
                !edited ||
                (input.seenUpdatedAt !== undefined &&
                  input.seenUpdatedAt.getTime() !== edited.updatedAt.getTime())
              ) {
                return yield* stale(input.code);
              }
            }
            // A date the book already has is not ahead of anything: its own prices change, as do
            // those of a book that has not started yet.
            if (
              existing &&
              existing.startsOn == null &&
              ahead !== null &&
              (ahead !== existing.effectiveDate || input.scheduledId !== undefined)
            ) {
              if (
                input.scheduledId === undefined &&
                input.seenUpdatedAt !== undefined &&
                input.seenUpdatedAt.getTime() !== existing.updatedAt.getTime()
              ) {
                return yield* stale(input.code);
              }
              yield* schedule(
                input,
                { effectiveDate: ahead, currency: input.currency ?? existing.currency },
                actor,
              );
              const supplierCode =
                input.supplierCode === undefined ? existing.supplierCode : input.supplierCode;
              const active = input.active ?? existing.active;
              if (
                name !== existing.name ||
                supplierCode !== existing.supplierCode ||
                active !== existing.active
              ) {
                yield* sql`
                  UPDATE board_price_books SET name = ${name}, supplier_code = ${supplierCode},
                    active = ${active}, updated_at = now(), updated_by = ${actor}
                  WHERE code = ${input.code}
                `.pipe(Effect.orDie);
              }
              return (yield* find(input.code))!;
            }
            if (existing) {
              const active = input.active ?? existing.active;
              // Still to start: on its new date, unless it is switched on or dated today by hand.
              const startsOn = existing.startsOn != null && !active ? ahead : null;
              const next = {
                name,
                supplierCode:
                  input.supplierCode === undefined ? existing.supplierCode : input.supplierCode,
                currency: input.currency ?? existing.currency,
                effectiveDate: input.effectiveDate ?? existing.effectiveDate,
                active: active || (existing.startsOn != null && startsOn === null),
              };
              // Waiting prices moved to today or before: they go in now.
              if (input.scheduledId !== undefined) {
                yield* sql`
                  DELETE FROM board_price_book_scheduled WHERE id = ${input.scheduledId}
                `.pipe(Effect.orDie);
              }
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
                input.scheduledId === undefined &&
                input.seenUpdatedAt !== undefined &&
                input.seenUpdatedAt.getTime() !== existing.updatedAt.getTime()
              ) {
                return yield* stale(input.code);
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
                  starts_on = ${startsOn},
                  updated_at = now(),
                  updated_by = ${actor}
                WHERE code = ${input.code}
              `.pipe(Effect.orDie);
            } else {
              yield* sql`
                INSERT INTO board_price_books
                  (code, name, supplier_code, currency, effective_date, body, active, starts_on,
                   updated_by)
                VALUES (${input.code}, ${name}, ${input.supplierCode ?? null},
                        ${input.currency ?? "CAD"},
                        coalesce(${input.effectiveDate ?? null}::date, current_date),
                        ${body}::jsonb, ${ahead === null && (input.active ?? true)},
                        ${input.active === false ? null : ahead}, ${actor})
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

      const scheduled = Effect.fn("PriceBookRepo.scheduled")(function* (code?: string) {
        return yield* decodeScheduled(sql`
          SELECT ${sql.literal(scheduledSelect)} FROM board_price_book_scheduled
          WHERE ${code === undefined ? sql`true` : sql`book_code = ${code}`}
          ORDER BY effective_date, book_code
        `);
      });

      const cancelScheduled = Effect.fn("PriceBookRepo.cancelScheduled")(function* (id: number) {
        const gone =
          yield* sql`DELETE FROM board_price_book_scheduled WHERE id = ${id} RETURNING id`.pipe(
            Effect.orDie,
          );
        if (gone.length === 0) {
          return yield* new NotFound({ entity: "ScheduledPriceBook", key: String(id) });
        }
      });

      const applyDue = Effect.fn("PriceBookRepo.applyDue")(function* (day: string) {
        return yield* transaction(
          Effect.gen(function* () {
            // Taken off the waiting list first, so two runs at once never put one in twice.
            const due = yield* decodeScheduled(sql`
              DELETE FROM board_price_book_scheduled WHERE effective_date <= ${day}::date
              RETURNING ${sql.literal(scheduledSelect)}
            `);
            const inOrder = [...due].sort((a, b) => (a.effectiveDate < b.effectiveDate ? -1 : 1));
            for (const next of inOrder) {
              const book = yield* find(next.bookCode, true);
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
              `.pipe(Effect.orDie);
            }
            const started = yield* sql`
              UPDATE board_price_books SET active = true, starts_on = NULL, updated_at = now()
              WHERE starts_on <= ${day}::date RETURNING code
            `.pipe(Effect.orDie);
            return due.length + started.length;
          }),
        );
      });

      return PriceBookRepo.of({
        list,
        get,
        upsert,
        history,
        restore,
        scheduled,
        cancelScheduled,
        applyDue,
      });
    }),
  );
}
