/**
 * `pnpm import:inventory --input <stock list.json> [--dry-run]`: make RL One's stock what the
 * accounting system's stock list says (docs/inventory-import.md). Every line goes to
 * `inventory-report.csv` (or `inventory-report-dry-run.csv`) beside the list, which is live
 * business data and must be outside any repository. The database is DATABASE_URL, or this
 * checkout's; one not on this machine needs `--confirm-remote <host>`.
 */

import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import * as Console from "effect/Console";
import { Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { confirmRemoteFlag, csv, databaseAs, dryRunFlag, reportHeading } from "./import-command.ts";
import {
  STOCK_IMPORT_USER,
  StockImport,
  type StockImportLine,
  type StockImportOutcome,
  type StockImportReport,
} from "./inventory-import/StockImport.ts";
import { StockList } from "./inventory-import/StockList.ts";
import { databaseFor, explain, fromCwd, insideCheckout, Refused } from "./quote-import/cli.ts";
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

const named = (l: { readonly no: string; readonly partNo: string; readonly detail: string }) =>
  `${l.no}  ${l.partNo}  ${l.detail}`;

const reportText = (report: StockImportReport, host: string, file: string) => {
  const out = [
    reportHeading(report.dryRun, host, "Loaded into"),
    `${report.lines.length} lines, ${money(totalValue(report.lines))} on the list.\n`,
  ];
  const some = (rows: ReadonlyArray<string>, rest: string) => {
    out.push(...rows.slice(0, SHOWN).map((row) => `    - ${row}`));
    if (rows.length > SHOWN) out.push(`    … ${rest}`);
  };
  for (const [outcome, label] of LABELS) {
    const lines = report.lines.filter((l) => l.outcome === outcome);
    if (lines.length === 0) continue;
    out.push(
      `  ${label.padEnd(56)}${String(lines.length).padStart(5)}  ${money(totalValue(lines))}`,
    );
    if (TO_CHECK.has(outcome)) some(lines.map(named), `all ${lines.length} in the report file`);
  }
  const made = new Set(report.lines.filter((l) => l.madePart).map((l) => l.partNo));
  out.push(`\n  Parts made: ${made.size}`);
  if (report.newGrades.length > 0) {
    out.push(`  Board grades added, with no price: ${report.newGrades.join(", ")}`);
  }
  const { accounts } = report;
  if (accounts) {
    out.push(`  Items whose own accounts were kept: ${accounts.kept}`);
    for (const [label, rows] of [
      ["Revenue accounts that are no income account in Setup, not kept", accounts.unknownIncome],
      ["Entries on a part with other accounts, not kept", accounts.clashes],
      [
        "Items whose account is not their style's (all are in Setup > Income accounts)",
        accounts.differs.map(named),
      ],
    ] as const) {
      if (rows.length === 0) continue;
      out.push(`  ${label}: ${rows.length}`);
      some(rows, `and ${rows.length - SHOWN} more`);
    }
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
    dryRun: dryRunFlag(),
    overwriteMoved: Flag.Boolean("overwrite-moved").pipe(
      Flag.withDescription("Also set stock that staff have moved since the last load"),
      Flag.withDefault(false),
    ),
    confirmRemote: confirmRemoteFlag,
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
          Layer.provide(databaseAs(STOCK_IMPORT_USER, url)),
        ),
      ),
    );
    const reportFile = NodePath.join(
      dir,
      dryRun ? "inventory-report-dry-run.csv" : "inventory-report.csv",
    );
    const rows = report.lines.map((l) => [
      l.outcome,
      l.no,
      l.description,
      l.partNo,
      l.madePart ? "new" : "",
      l.before,
      l.after,
      l.value,
      l.detail,
    ]);
    const header = "outcome,no,description,part,new_part,stock_before,stock_after,value,detail";
    NodeFs.writeFileSync(reportFile, csv(header, rows), { mode: 0o600 });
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
