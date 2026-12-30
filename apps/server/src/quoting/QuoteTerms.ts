import { BUSINESS_TIME_ZONE, businessDate, type QuotingSettingsValue } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";

type Wording = Pick<QuotingSettingsValue, "terms" | "closing" | "printValidUntil">;

/**
 * The number and day of Setup's wording of the terms, kept as a new version when it is not the
 * latest one kept. Runs in the caller's transaction.
 */
export const termsVersion = (sql: SqlClient.SqlClient, now: Wording) =>
  Effect.gen(function* () {
    const read = Effect.map(
      sql<{ version: number; day: string; same: boolean }>`
        SELECT version, (created_at AT TIME ZONE ${BUSINESS_TIME_ZONE})::date::text AS day,
               (terms = ${now.terms} AND closing = ${now.closing}
                AND print_valid_until = ${now.printValidUntil}) AS same
        FROM quoting_terms_versions ORDER BY version DESC LIMIT 1
      `,
      (rows) => rows[0],
    );
    let latest = yield* read;
    if (!latest?.same) {
      // One at a time, so two saves can't take the same number.
      yield* sql`LOCK TABLE quoting_terms_versions IN SHARE ROW EXCLUSIVE MODE`;
      latest = yield* read;
    }
    if (latest?.same) return { version: latest.version, day: latest.day };
    const version = (latest?.version ?? 0) + 1;
    yield* sql`
      INSERT INTO quoting_terms_versions ${sql.insert({
        version,
        terms: now.terms,
        closing: now.closing,
        print_valid_until: now.printValidUntil,
        created_by: yield* actorId,
      })}
    `;
    return { version, day: businessDate() };
  }).pipe(Effect.orDie);

/**
 * What a quote being sent keeps (`Quote.sentTerms`): its own terms or Setup's, with Setup's
 * closing, and the number of the wording.
 */
export const termsToSend = (sql: SqlClient.SqlClient, settings: Wording, ownTerms: string | null) =>
  Effect.map(termsVersion(sql, settings), ({ version, day }) => ({
    version,
    versionDate: day,
    changed: ownTerms !== null,
    terms: ownTerms ?? settings.terms,
    closing: settings.closing,
    printValidUntil: settings.printValidUntil,
  }));
