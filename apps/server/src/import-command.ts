import { PgClient } from "@effect/sql-pg";
import { Flag } from "effect/cli";
import * as Redacted from "effect/Redacted";
import { historySession } from "./history/session.ts";
import { csvField } from "./quote-import/cli.ts";

/** What the import commands (`import-*.ts`) have in common, beside `quote-import/cli.ts`. */

export const dryRunFlag = (does = "Load everything, report, then roll it all back") =>
  Flag.Boolean("dry-run").pipe(Flag.withDescription(does), Flag.withDefault(false));

export const confirmRemoteFlag = Flag.String("confirm-remote").pipe(
  Flag.withDescription("Allow a database not on this machine: give its host name"),
  Flag.optional,
);

/** The database at `url`, its changes recorded as made by `user`. */
export const databaseAs = (user: { readonly id: string }, url: string) =>
  PgClient.layer({ url: Redacted.make(url), startupParameters: historySession(user.id) });

/** A CSV file's text. */
export const csv = (header: string, rows: ReadonlyArray<ReadonlyArray<unknown>>) =>
  `${[header, ...rows.map((row) => row.map(csvField).join(","))].join("\n")}\n`;

/** A report's first line. */
export const reportHeading = (dryRun: boolean, host: string, did = "Imported into") =>
  dryRun ? `\nDRY RUN against ${host}: everything below was rolled back.` : `\n${did} ${host}.`;
