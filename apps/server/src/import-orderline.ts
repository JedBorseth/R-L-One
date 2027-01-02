/**
 * `pnpm import:orderline --input <snapshot dir> [--dry-run]`: load an OrderlineBOX snapshot
 * (written by `tools/orderline-export`) into the database, then print what was loaded, what was
 * skipped and why, and totals to check against OrderlineBOX (docs/old-system-import.md). The
 * database is DATABASE_URL, or this checkout's; one not on this machine needs `--confirm-remote
 * <host>`.
 */

import { NodeRuntime, NodeServices } from "@effect/platform-node";
import * as Console from "effect/Console";
import { Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { confirmRemoteFlag, databaseAs, dryRunFlag, reportHeading } from "./import-command.ts";
import { type ImportReport, OrderlineImport } from "./orderline-import/Importer.ts";
import { IMPORT_USER } from "./orderline-import/Run.ts";
import { databaseFor, explain, fromCwd } from "./quote-import/cli.ts";

const pad = (value: string | number, width: number) => String(value).padStart(width);
const money = (n: number) =>
  n.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const reportText = (report: ImportReport, host: string) => {
  const { snapshot } = report;
  const out = [
    reportHeading(report.dryRun, host),
    `Snapshot ${snapshot.dir} (started ${snapshot.createdAt || "?"}, last read ${snapshot.updatedAt || "?"}${snapshot.complete ? "" : ", NOT complete"})`,
  ];
  const withExamples = (line: string, examples: ReadonlyArray<string>) =>
    out.push(`  ${line}`, ...examples.map((example) => `    - ${example}`));

  if (snapshot.missingStages.length > 0)
    out.push(`Stages not in the snapshot: ${snapshot.missingStages.join(", ")}`);
  if (snapshot.invalidRecords.length > 0)
    out.push(
      `Record files that could not be read (NOT imported): ${snapshot.invalidRecords.length}`,
      ...snapshot.invalidRecords.slice(0, 10).map((r) => `  - ${r}`),
    );
  if (snapshot.incompleteRecords.length > 0)
    out.push(
      `Records only partly read: ${snapshot.incompleteRecords.length} (e.g. ${snapshot.incompleteRecords.slice(0, 5).join(", ")})`,
    );

  out.push(
    `\n${"Table".padEnd(28)}${pad("new", 9)}${pad("updated", 9)}${pad("skipped", 9)}`,
    ...report.tallies.map(
      (t) => `${t.entity.padEnd(28)}${pad(t.inserted, 9)}${pad(t.updated, 9)}${pad(t.skipped, 9)}`,
    ),
    "\nNumber series (next number before -> after)",
  );
  for (const after of report.sequences.after) {
    const before = report.sequences.before.find((b) => b.name === after.name);
    const moved = before && before.next_value !== after.next_value;
    out.push(
      `  ${after.name.padEnd(16)}${pad(before?.next_value ?? "?", 10)} -> ${pad(after.next_value, 10)}${moved ? "" : "  (unchanged)"}${after.max_value === null ? "" : `  max ${after.max_value}`}`,
    );
  }

  if (snapshot.sourceErrors.length > 0) {
    out.push("\nRecords OrderlineBOX would not give the extractor (from the manifest)");
    for (const e of snapshot.sourceErrors) withExamples(`${e.stage}: ${e.count}`, e.examples);
  }
  if (snapshot.archiveOnly.length > 0)
    out.push(
      `\nStages read but not imported: ${snapshot.archiveOnly
        .map((s) => `${s.stage} (${s.records} records)`)
        .join(", ")}`,
    );

  out.push(
    "\nTotals to check against OrderlineBOX",
    ...report.totals.map(
      (t) =>
        `  ${t.label.padEnd(30)}${pad(/value|total/i.test(t.label) ? money(t.value) : t.value, 16)}`,
    ),
    `\nChecked against OrderlineBOX's own reports\n  ${"".padEnd(34)}${pad("OrderlineBOX", 14)}${pad("RL One", 14)}${pad("differ", 8)}`,
  );
  for (const r of report.reconciliation) {
    const show = (n: number | null) =>
      n === null ? "no report" : /value/i.test(r.label) ? money(n) : n;
    withExamples(
      `${r.label.padEnd(34)}${pad(show(r.orderline), 14)}${pad(show(r.rlOne), 14)}${pad(r.differences, 8)}`,
      r.examples,
    );
  }

  if (report.warnings.length > 0) {
    out.push("\nWarnings");
    for (const w of report.warnings) withExamples(`${w.category}: ${w.count}`, w.examples);
  }
  out.push("\nNot imported", ...report.notImported.map((n) => `  - ${n}`));
  return out.join("\n");
};

const importOrderline = Command.make(
  "import-orderline",
  {
    input: Flag.Directory("input", { mustExist: true }).pipe(
      Flag.withDescription("The snapshot directory the extractor wrote"),
    ),
    dryRun: dryRunFlag(),
    allowIncomplete: Flag.Boolean("allow-incomplete").pipe(
      Flag.withDescription("Load a snapshot whose extraction did not finish"),
      Flag.withDefault(false),
    ),
    confirmRemote: confirmRemoteFlag,
    json: Flag.Boolean("json").pipe(
      Flag.withDescription("Print the report as JSON"),
      Flag.withDefault(false),
    ),
  },
  Effect.fn("importOrderline")(function* ({ input, dryRun, allowIncomplete, confirmRemote, json }) {
    const { url, host } = yield* databaseFor(confirmRemote);
    const dir = yield* fromCwd(input);
    const report = yield* OrderlineImport.use((s) =>
      s.run({ input: dir, dryRun, allowIncomplete }),
    ).pipe(Effect.provide(OrderlineImport.layer.pipe(Layer.provide(databaseAs(IMPORT_USER, url)))));
    yield* Console.log(json ? JSON.stringify(report, null, 2) : reportText(report, host));
  }),
).pipe(Command.withDescription("Load an OrderlineBOX snapshot into RL One"));

const failed = explain("import-orderline");

importOrderline.pipe(
  Command.run({ version: "1.0.0" }),
  Effect.catchTags({
    Refused: (e) => failed(e.message),
    OrderlineImportError: (e) => failed(e.message),
    SnapshotError: (e) => failed(`cannot read ${e.file}: ${e.message}`),
  }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
