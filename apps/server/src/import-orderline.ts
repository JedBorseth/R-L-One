/**
 * `pnpm import:orderline --input <snapshot dir> [--dry-run]`: load an OrderlineBOX snapshot
 * (written by `tools/orderline-export`) into the database, then print what was loaded,
 * what was skipped and why, and totals to check against OrderlineBOX.
 *
 * The database is DATABASE_URL, or this checkout's database on the shared dev server. Any
 * other server than this machine's is refused unless `--confirm-remote <host>` names it.
 * See docs/orderline-migration.md.
 */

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
import { type ImportReport, OrderlineImport } from "./orderline-import/Importer.ts";
import { IMPORT_USER } from "./orderline-import/Run.ts";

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

const pad = (value: string | number, width: number) => String(value).padStart(width);
const money = (n: number) =>
  n.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const printReport = (report: ImportReport, host: string) =>
  Effect.gen(function* () {
    const { snapshot } = report;
    yield* Console.log(
      report.dryRun
        ? `\nDRY RUN against ${host}: everything below was rolled back.`
        : `\nImported into ${host}.`,
    );
    yield* Console.log(
      `Snapshot ${snapshot.dir} (started ${snapshot.createdAt || "?"}, last read ${snapshot.updatedAt || "?"}${snapshot.complete ? "" : ", NOT complete"})`,
    );
    if (snapshot.missingStages.length > 0)
      yield* Console.log(`Stages not in the snapshot: ${snapshot.missingStages.join(", ")}`);
    if (snapshot.invalidRecords.length > 0) {
      yield* Console.log(
        `Record files that could not be read (NOT imported): ${snapshot.invalidRecords.length}`,
      );
      for (const r of snapshot.invalidRecords.slice(0, 10)) yield* Console.log(`  - ${r}`);
    }
    if (snapshot.incompleteRecords.length > 0)
      yield* Console.log(
        `Records only partly read: ${snapshot.incompleteRecords.length} (e.g. ${snapshot.incompleteRecords.slice(0, 5).join(", ")})`,
      );

    yield* Console.log(
      `\n${"Table".padEnd(28)}${pad("new", 9)}${pad("updated", 9)}${pad("skipped", 9)}`,
    );
    for (const t of report.tallies)
      yield* Console.log(
        `${t.entity.padEnd(28)}${pad(t.inserted, 9)}${pad(t.updated, 9)}${pad(t.skipped, 9)}`,
      );

    yield* Console.log("\nNumber series (next number before -> after)");
    for (const after of report.sequences.after) {
      const before = report.sequences.before.find((b) => b.name === after.name);
      const moved = before && before.next_value !== after.next_value;
      yield* Console.log(
        `  ${after.name.padEnd(16)}${pad(before?.next_value ?? "?", 10)} -> ${pad(after.next_value, 10)}${moved ? "" : "  (unchanged)"}${after.max_value === null ? "" : `  max ${after.max_value}`}`,
      );
    }

    if (snapshot.sourceErrors.length > 0) {
      yield* Console.log("\nRecords OrderlineBOX would not give the extractor (from the manifest)");
      for (const e of snapshot.sourceErrors) {
        yield* Console.log(`  ${e.stage}: ${e.count}`);
        for (const x of e.examples) yield* Console.log(`    - ${x}`);
      }
    }
    if (snapshot.archiveOnly.length > 0)
      yield* Console.log(
        `\nStages read but not imported: ${snapshot.archiveOnly
          .map((s) => `${s.stage} (${s.records} records)`)
          .join(", ")}`,
      );

    yield* Console.log("\nTotals to check against OrderlineBOX");
    for (const t of report.totals)
      yield* Console.log(
        `  ${t.label.padEnd(30)}${pad(/value|total/i.test(t.label) ? money(t.value) : t.value, 16)}`,
      );

    yield* Console.log(
      `\nChecked against OrderlineBOX's own reports\n  ${"".padEnd(34)}${pad("OrderlineBOX", 14)}${pad("RL One", 14)}${pad("differ", 8)}`,
    );
    for (const r of report.reconciliation) {
      const show = (n: number | null) =>
        n === null ? "no report" : /value/i.test(r.label) ? money(n) : n;
      yield* Console.log(
        `  ${r.label.padEnd(34)}${pad(show(r.orderline), 14)}${pad(show(r.rlOne), 14)}${pad(r.differences, 8)}`,
      );
      for (const e of r.examples) yield* Console.log(`    - ${e}`);
    }

    if (report.warnings.length > 0) {
      yield* Console.log("\nWarnings");
      for (const w of report.warnings) {
        yield* Console.log(`  ${w.category}: ${w.count}`);
        for (const e of w.examples) yield* Console.log(`    - ${e}`);
      }
    }
    yield* Console.log("\nNot imported");
    for (const n of report.notImported) yield* Console.log(`  - ${n}`);
  });

const importOrderline = Command.make(
  "import-orderline",
  {
    input: Flag.Directory("input", { mustExist: true }).pipe(
      Flag.withDescription("The snapshot directory the extractor wrote"),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Load everything, report, then roll it all back"),
      Flag.withDefault(false),
    ),
    allowIncomplete: Flag.Boolean("allow-incomplete").pipe(
      Flag.withDescription("Load a snapshot whose extraction did not finish"),
      Flag.withDefault(false),
    ),
    confirmRemote: Flag.String("confirm-remote").pipe(
      Flag.withDescription("Allow a database not on this machine: give its host name"),
      Flag.optional,
    ),
    json: Flag.Boolean("json").pipe(
      Flag.withDescription("Print the report as JSON"),
      Flag.withDefault(false),
    ),
  },
  Effect.fn("importOrderline")(function* ({ input, dryRun, allowIncomplete, confirmRemote, json }) {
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
    const report = yield* OrderlineImport.use((s) =>
      s.run({ input: dir, dryRun, allowIncomplete }),
    ).pipe(
      Effect.provide(
        OrderlineImport.layer.pipe(
          Layer.provide(
            PgClient.layer({
              url: Redacted.make(url),
              startupParameters: historySession(IMPORT_USER.id),
            }),
          ),
        ),
      ),
    );
    if (json) yield* Console.log(JSON.stringify(report, null, 2));
    else yield* printReport(report, host);
  }),
).pipe(Command.withDescription("Load an OrderlineBOX snapshot into RL One"));

/** Expected failures as one plain line (and a failing exit code), not a stack trace. */
const explain = (message: string) =>
  Console.error(`import-orderline: ${message}`).pipe(
    Effect.andThen(
      Effect.sync(() => {
        process.exitCode = 1;
      }),
    ),
  );

importOrderline.pipe(
  Command.run({ version: "1.0.0" }),
  Effect.catchTags({
    Refused: (e) => explain(e.message),
    OrderlineImportError: (e) => explain(e.message),
    SnapshotError: (e) => explain(`cannot read ${e.file}: ${e.message}`),
  }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
