/**
 * `pnpm import:inventory --input <stock list.json> [--dry-run]`: make RL One's stock what the
 * accounting system's stock list says (docs/inventory-import.md), then print what changed.
 * Every line goes to `inventory-report.csv` (or `inventory-report-dry-run.csv`) beside the
 * list, which is live business data and must be outside any repository.
 *
 * The database is DATABASE_URL, or this checkout's database on the shared dev server. Any
 * other server than this machine's is refused unless `--confirm-remote <host>` names it.
 */

import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { PgClient } from "@effect/sql-pg";
import * as Console from "effect/Console";
import { Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { historySession } from "./history/session.ts";
import {
  STOCK_IMPORT_USER,
  StockImport,
  type StockImportLine,
  type StockImportOutcome,
  type StockImportReport,
} from "./inventory-import/StockImport.ts";
import { StockList } from "./inventory-import/StockList.ts";
import {
  csvField,
  databaseFor,
  explain,
  fromCwd,
  insideCheckout,
  Refused,
} from "./quote-import/cli.ts";
import { SharedLive } from "./shared/index.ts";

const LABELS: ReadonlyArray<readonly [StockImportOutcome, string]> = [
  ["set", "Set to the list's quantity and cost"],
  ["unchanged", "Already right"],
  ["emptied", "Emptied: loaded before, not on the list now"],
  ["waiting", "Not loaded: RL One needs something first"],
  ["moved since", "Left alone: staff moved the stock since the last load"],
  ["held for jobs", "Left alone: more is allocated to jobs than the list has"],
];
/** Outcomes someone has to look at, so their lines are printed as well as counted. */
const TO_CHECK = new Set<StockImportOutcome>([
  "emptied",
  "waiting",
  "moved since",
  "held for jobs",
]);
const SHOWN = 20;

const money = (n: number) => n.toLocaleString("en-CA", { style: "currency", currency: "CAD" });
const totalValue = (lines: ReadonlyArray<StockImportLine>) =>
  lines.reduce((n, l) => n + l.value, 0);

const readList = Effect.fn("importInventory.readList")(function* (file: string) {
  const raw = yield* Effect.try({
    try: () => NodeFs.readFileSync(file, "utf8"),
    catch: () => new Refused({ message: `cannot read ${file}` }),
  });
  return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(StockList))(raw).pipe(
    Effect.mapError((e) => new Refused({ message: `${file} is not a stock list: ${e.message}` })),
  );
});

const reportText = (report: StockImportReport, host: string, file: string) => {
  const out = [
    report.dryRun
      ? `\nDRY RUN against ${host}: everything below was rolled back.`
      : `\nLoaded into ${host}.`,
    `${report.lines.length} lines, ${money(totalValue(report.lines))} on the list.\n`,
  ];
  for (const [outcome, label] of LABELS) {
    const lines = report.lines.filter((l) => l.outcome === outcome);
    if (lines.length === 0) continue;
    out.push(
      `  ${label.padEnd(56)}${String(lines.length).padStart(5)}  ${money(totalValue(lines))}`,
    );
    if (!TO_CHECK.has(outcome)) continue;
    for (const l of lines.slice(0, SHOWN)) out.push(`    - ${l.no}  ${l.partNo}  ${l.detail}`);
    if (lines.length > SHOWN) out.push(`    … all ${lines.length} in the report file`);
  }
  const made = new Set(report.lines.filter((l) => l.madePart).map((l) => l.partNo));
  out.push(`\n  Parts made: ${made.size}`);
  if (report.newGrades.length > 0) {
    out.push(`  Board grades added, with no price: ${report.newGrades.join(", ")}`);
  }
  const { accounts } = report;
  if (accounts) {
    out.push(`  Items whose own accounts were kept: ${accounts.kept}`);
    const some = (label: string, rows: ReadonlyArray<string>) => {
      if (rows.length === 0) return;
      out.push(`  ${label}: ${rows.length}`);
      for (const row of rows.slice(0, SHOWN)) out.push(`    - ${row}`);
      if (rows.length > SHOWN) out.push(`    … and ${rows.length - SHOWN} more`);
    };
    some("Revenue accounts that are no income account in Setup, not kept", accounts.unknownIncome);
    some("Entries on a part with other accounts, not kept", accounts.clashes);
    some(
      "Items whose account is not their style's (all are in Setup > Income accounts)",
      accounts.differs.map((d) => `${d.no}  ${d.partNo}  ${d.detail}`),
    );
  }
  out.push(`\nEvery line: ${file}`);
  return out.join("\n");
};

const importInventory = Command.make(
  "import-inventory",
  {
    input: Flag.File("input").pipe(
      Flag.withDescription("The stock list, as JSON (docs/inventory-import.md)"),
    ),
    dryRun: Flag.Boolean("dry-run").pipe(
      Flag.withDescription("Load everything, report, then roll it all back"),
      Flag.withDefault(false),
    ),
    overwriteMoved: Flag.Boolean("overwrite-moved").pipe(
      Flag.withDescription("Also set stock that staff have moved since the last load"),
      Flag.withDefault(false),
    ),
    confirmRemote: Flag.String("confirm-remote").pipe(
      Flag.withDescription("Allow a database not on this machine: give its host name"),
      Flag.optional,
    ),
  },
  Effect.fn("importInventory")(function* ({ input, dryRun, overwriteMoved, confirmRemote }) {
    const { url, host } = yield* databaseFor(confirmRemote);
    const file = yield* fromCwd(input);
    const dir = NodePath.dirname(file);
    if (insideCheckout(dir)) {
      return yield* new Refused({
        message: `${dir} is inside a git checkout. Keep the stock list outside any repository.`,
      });
    }
    const list = yield* readList(file);
    const report = yield* StockImport.use((s) => s.run({ list, dryRun, overwriteMoved })).pipe(
      Effect.provide(
        StockImport.layer.pipe(
          Layer.provide(SharedLive),
          Layer.provide(
            PgClient.layer({
              url: Redacted.make(url),
              startupParameters: historySession(STOCK_IMPORT_USER.id),
            }),
          ),
        ),
      ),
    );
    const reportFile = NodePath.join(
      dir,
      dryRun ? "inventory-report-dry-run.csv" : "inventory-report.csv",
    );
    const rows = report.lines.map((l) =>
      [
        l.outcome,
        l.no,
        l.description,
        l.partNo,
        l.madePart ? "new" : "",
        l.before,
        l.after,
        l.value,
        l.detail,
      ]
        .map(csvField)
        .join(","),
    );
    const header = "outcome,no,description,part,new_part,stock_before,stock_after,value,detail";
    NodeFs.writeFileSync(reportFile, `${[header, ...rows].join("\n")}\n`, { mode: 0o600 });
    yield* Console.log(reportText(report, host, reportFile));
  }),
).pipe(Command.withDescription("Set RL One's stock from the accounting system's stock list"));

importInventory.pipe(
  Command.run({ version: "1.0.0" }),
  Effect.catchTags({
    Refused: (e) => explain("import-inventory")(e.message),
    StockImportError: (e) => explain("import-inventory")(e.message),
  }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
