/**
 * `pnpm import:quotes --input <prepared dir> [--dry-run]`: load the items read from RL
 * Packaging's old quote letters and dockets (tools/quote-import, docs/quote-import.md) as
 * AI-converted items, each waiting for a person to check it. Prints what was created and what
 * was skipped and why, and writes `load-report.csv` and `unmatched-customers.csv` beside the
 * input.
 *
 * `customer-matches.csv` in the input directory (columns `folder,code`), when there, names the
 * customer for a folder by hand, ahead of every rule.
 *
 * The database is DATABASE_URL, or this checkout's database on the shared dev server. Any
 * other server than this machine's is refused unless `--confirm-remote <host>` names it.
 */

import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { PgClient } from "@effect/sql-pg";
import { CurrentUser, staffUserWithRoles } from "@rl-one/domain";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import { Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { devDatabaseUrl } from "../../../infra/dev-database.ts";
import { historySession } from "./history/session.ts";
import {
  IMPORT_USER,
  type ItemResult,
  PreparedItem,
  QuoteImport,
  type QuoteImportReport,
} from "./quote-import/QuoteImport.ts";
import { SharedLive } from "./shared/index.ts";

const repoRoot = NodePath.resolve(import.meta.dirname, "../../..");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** The import was refused before it touched the database. */
class Refused extends Schema.TaggedError<Refused>()("Refused", { message: Schema.String }) {}

const databaseUrl = Effect.gen(function* () {
  const configured = yield* Config.option(Config.Redacted("DATABASE_URL"));
  return Option.isSome(configured) ? Redacted.value(configured.value) : devDatabaseUrl(repoRoot);
});

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

const decodeItem = Schema.decodeUnknownEffect(Schema.fromJsonString(PreparedItem));

const readItems = (file: string) =>
  Effect.forEach(
    NodeFs.readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== ""),
    (line, i) =>
      decodeItem(line).pipe(
        Effect.mapError(
          (error) => new Refused({ message: `${file} line ${i + 1}: ${error.message}` }),
        ),
      ),
  );

/** A CSV field, quoted when it needs to be. */
const field = (value: unknown) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** `folder,code` rows; a folder name may be quoted. */
const readMatches = (file: string): Map<string, string> => {
  const matches = new Map<string, string>();
  if (!NodeFs.existsSync(file)) return matches;
  for (const line of NodeFs.readFileSync(file, "utf8").split("\n").slice(1)) {
    const m = /^\s*(?:"((?:[^"]|"")*)"|([^,]*)),\s*([A-Za-z0-9]+)\s*$/.exec(line);
    if (m) matches.set((m[1] ?? m[2] ?? "").replaceAll('""', '"').trim(), m[3]!.toUpperCase());
  }
  return matches;
};

const writeReports = (dir: string, report: QuoteImportReport) => {
  const rows = report.results.map((r: ItemResult) =>
    [r.itemNo, r.outcome, r.customerCode, r.folder, r.detail].map(field).join(","),
  );
  NodeFs.writeFileSync(
    NodePath.join(dir, "load-report.csv"),
    `${["item_no,outcome,customer,folder,detail", ...rows].join("\n")}\n`,
  );
  NodeFs.writeFileSync(
    NodePath.join(dir, "unmatched-customers.csv"),
    `${["folder,code", ...report.unmatchedFolders.map((f) => `${field(f.folder)},`)].join("\n")}\n`,
  );
};

const printReport = (report: QuoteImportReport, host: string, dir: string) =>
  Effect.gen(function* () {
    yield* Console.log(
      report.dryRun
        ? `\nDRY RUN against ${host}: everything below was rolled back.`
        : `\nImported into ${host}.`,
    );
    const counts = new Map<string, number>();
    for (const r of report.results) counts.set(r.outcome, (counts.get(r.outcome) ?? 0) + 1);
    yield* Console.log(`\n${report.results.length} items`);
    for (const [outcome, n] of counts) yield* Console.log(`  ${outcome.padEnd(36)}${n}`);
    const unmatched = new Map<string, number>();
    for (const r of report.results.filter((x) => x.outcome === "created" && x.detail))
      for (const part of r.detail.split("; ")) {
        const what = part.replace(/^no /, "").split(" ")[0] ?? part;
        unmatched.set(what, (unmatched.get(what) ?? 0) + 1);
      }
    if (unmatched.size > 0) {
      yield* Console.log("\nCreated without (left for the person checking it)");
      for (const [what, n] of unmatched) yield* Console.log(`  ${what.padEnd(36)}${n}`);
    }
    const failed = report.results.filter((r) => r.outcome === "failed");
    for (const r of failed.slice(0, 10)) yield* Console.log(`  failed ${r.itemNo}: ${r.detail}`);
    if (report.unmatchedFolders.length > 0)
      yield* Console.log(
        `\n${report.unmatchedFolders.length} customer folders not matched: name each one's ` +
          `account code in ${NodePath.join(dir, "customer-matches.csv")} ` +
          `(start from unmatched-customers.csv) and run again.`,
      );
    yield* Console.log(`\nEvery item: ${NodePath.join(dir, "load-report.csv")}`);
  });

const importUser = staffUserWithRoles(IMPORT_USER, ["admin"]);

const importQuotes = Command.make(
  "import-quotes",
  {
    input: Flag.Directory("input", { mustExist: true }).pipe(
      Flag.withDescription("The directory prepare.py wrote (records.jsonl)"),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Load everything, report, then roll it all back"),
      Flag.withDefault(false),
    ),
    confirmRemote: Flag.String("confirm-remote").pipe(
      Flag.withDescription("Allow a database not on this machine: give its host name"),
      Flag.optional,
    ),
  },
  Effect.fn("importQuotes")(function* ({ input, dryRun, confirmRemote }) {
    const url = yield* databaseUrl;
    const host = hostOf(url);
    if (!LOCAL_HOSTS.has(host)) {
      const confirmed = Option.getOrUndefined(confirmRemote);
      if (confirmed !== host)
        return yield* new Refused({
          message:
            `DATABASE_URL points at ${host || "an unreadable URL"}, not this machine. ` +
            `To load into it, pass --confirm-remote ${host || "<host>"}.`,
        });
    }
    const cwd = (yield* Config.option(Config.String("INIT_CWD"))).pipe(
      Option.getOrElse(() => process.cwd()),
    );
    const dir = NodePath.resolve(cwd, input);
    const items = yield* readItems(NodePath.join(dir, "records.jsonl"));
    const matches = readMatches(NodePath.join(dir, "customer-matches.csv"));
    const report = yield* QuoteImport.use((s) => s.run({ items, matches, dryRun })).pipe(
      Effect.provideService(CurrentUser, importUser),
      Effect.provide(
        QuoteImport.layer.pipe(
          Layer.provide(SharedLive),
          Layer.provide(
            PgClient.layer({
              url: Redacted.make(url),
              startupParameters: historySession(IMPORT_USER.id),
            }),
          ),
        ),
      ),
    );
    writeReports(dir, report);
    yield* printReport(report, host, dir);
  }),
).pipe(Command.withDescription("Load items read from old quote letters into RL One"));

/** Expected failures as one plain line (and a failing exit code), not a stack trace. */
const explain = (message: string) =>
  Console.error(`import-quotes: ${message}`).pipe(
    Effect.andThen(
      Effect.sync(() => {
        process.exitCode = 1;
      }),
    ),
  );

importQuotes.pipe(
  Command.run({ version: "1.0.0" }),
  Effect.catchTag("Refused", (e) => explain(e.message)),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
