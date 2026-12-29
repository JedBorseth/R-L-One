/**
 * `pnpm import:notion --input <export dir> [--dry-run]`: load the sales team's Notion CRM
 * export (written by `tools/notion-export/pull.py`) into the database, then print what it
 * created, matched and added. The full list of where each Notion company went is written to
 * `import-report.json` (or `import-report-dry-run.json`) in the export directory, which is
 * outside any repository: it names companies.
 *
 * The database is DATABASE_URL, or this checkout's database on the shared dev server. Any
 * other server than this machine's is refused unless `--confirm-remote <host>` names it.
 * See docs/notion-import.md.
 */

import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { PgClient } from "@effect/sql-pg";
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
  NOTION_IMPORT_USER,
  NotionImport,
  type NotionImportReport,
} from "./notion-import/Importer.ts";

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

/** The export names real companies: it must not sit in a git checkout, where it could be committed. */
const insideCheckout = (dir: string) => {
  for (let at = NodePath.resolve(dir); ; at = NodePath.dirname(at)) {
    if (NodeFs.existsSync(NodePath.join(at, ".git"))) return true;
    if (NodePath.dirname(at) === at) return false;
  }
};

const printReport = (report: NotionImportReport, host: string, reportFile: string) =>
  Effect.gen(function* () {
    yield* Console.log(
      report.dryRun
        ? `\nDRY RUN against ${host}: everything below was rolled back.`
        : `\nImported into ${host}.`,
    );
    yield* Console.log(`${report.companies} companies in the export.\n`);
    for (const [label, n] of Object.entries(report.counts)) {
      yield* Console.log(`  ${label.padEnd(52)}${String(n).padStart(7)}`);
    }
    const filled = Object.entries(report.filled);
    if (filled.length > 0) {
      yield* Console.log("\nBlank fields filled on accounts already in RL One");
      for (const [field, n] of filled)
        yield* Console.log(`  ${field.padEnd(52)}${String(n).padStart(7)}`);
    }
    if (report.warnings.length > 0) {
      yield* Console.log("\nTo check");
      for (const w of report.warnings) {
        yield* Console.log(`  ${w.category}: ${w.count}`);
        for (const e of w.examples.slice(0, 12)) yield* Console.log(`    - ${e}`);
        if (w.examples.length > 12) yield* Console.log(`    … all ${w.count} in the report file`);
      }
    }
    yield* Console.log(`\nWhere every company went: ${reportFile}`);
  });

const importNotion = Command.make(
  "import-notion",
  {
    input: Flag.Directory("input", { mustExist: true }).pipe(
      Flag.withDescription("The export directory tools/notion-export/pull.py wrote"),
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
  Effect.fn("importNotion")(function* ({ input, dryRun, confirmRemote }) {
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
    if (insideCheckout(dir))
      return yield* new Refused({
        message: `${dir} is inside a git checkout. Keep the export outside any repository.`,
      });
    const report = yield* NotionImport.use((s) => s.run({ input: dir, dryRun })).pipe(
      Effect.provide(
        NotionImport.layer.pipe(
          Layer.provide(
            PgClient.layer({
              url: Redacted.make(url),
              startupParameters: historySession(NOTION_IMPORT_USER.id),
            }),
          ),
        ),
      ),
    );
    const reportFile = NodePath.join(
      dir,
      dryRun ? "import-report-dry-run.json" : "import-report.json",
    );
    NodeFs.writeFileSync(reportFile, JSON.stringify({ host, ...report }, null, 2), {
      mode: 0o600,
    });
    yield* printReport(report, host, reportFile);
  }),
).pipe(Command.withDescription("Load the sales team's Notion CRM export into RL One"));

/** Expected failures as one plain line (and a failing exit code), not a stack trace. */
const explain = (message: string) =>
  Console.error(`import-notion: ${message}`).pipe(
    Effect.andThen(
      Effect.sync(() => {
        process.exitCode = 1;
      }),
    ),
  );

importNotion.pipe(
  Command.run({ version: "1.0.0" }),
  Effect.catchTags({
    Refused: (e) => explain(e.message),
    NotionImportError: (e) => explain(e.message),
  }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
