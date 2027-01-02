/**
 * `pnpm import:notion --input <export dir> [--dry-run]`: load the sales team's Notion CRM export
 * (written by `tools/notion-export/pull.py`) into the database (docs/notion-import.md). Where each
 * Notion company went is written to `import-report.json` (or `import-report-dry-run.json`) in the
 * export directory, outside any repository: it names companies. The database is DATABASE_URL, or
 * this checkout's; one not on this machine needs `--confirm-remote <host>`.
 */

import * as NodeFs from "node:fs";
import * as NodePath from "node:path";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import * as Console from "effect/Console";
import { Command, Flag } from "effect/cli";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { confirmRemoteFlag, databaseAs, dryRunFlag, reportHeading } from "./import-command.ts";
import {
  NOTION_IMPORT_USER,
  NotionImport,
  type NotionImportReport,
} from "./notion-import/Importer.ts";
import { databaseFor, explain, fromCwd, insideCheckout, Refused } from "./quote-import/cli.ts";

const reportText = (report: NotionImportReport, host: string, reportFile: string) => {
  const counted = (counts: Readonly<Record<string, number>>) =>
    Object.entries(counts).map(([label, n]) => `  ${label.padEnd(52)}${String(n).padStart(7)}`);
  const out = [
    reportHeading(report.dryRun, host),
    `${report.companies} companies in the export.\n`,
    ...counted(report.counts),
  ];
  const filled = counted(report.filled);
  if (filled.length > 0) out.push("\nBlank fields filled on accounts already in RL One", ...filled);
  if (report.warnings.length > 0) {
    out.push("\nTo check");
    for (const w of report.warnings) {
      out.push(`  ${w.category}: ${w.count}`, ...w.examples.slice(0, 12).map((e) => `    - ${e}`));
      if (w.examples.length > 12) out.push(`    … all ${w.count} in the report file`);
    }
  }
  out.push(`\nWhere every company went: ${reportFile}`);
  return out.join("\n");
};

const importNotion = Command.make(
  "import-notion",
  {
    input: Flag.Directory("input", { mustExist: true }).pipe(
      Flag.withDescription("The export directory tools/notion-export/pull.py wrote"),
    ),
    dryRun: dryRunFlag(),
    confirmRemote: confirmRemoteFlag,
  },
  Effect.fn("importNotion")(function* ({ input, dryRun, confirmRemote }) {
    const { url, host } = yield* databaseFor(confirmRemote);
    const dir = yield* fromCwd(input);
    if (insideCheckout(dir))
      return yield* new Refused({
        message: `${dir} is inside a git checkout. Keep the export outside any repository.`,
      });
    const report = yield* NotionImport.use((s) => s.run({ input: dir, dryRun })).pipe(
      Effect.provide(NotionImport.layer.pipe(Layer.provide(databaseAs(NOTION_IMPORT_USER, url)))),
    );
    const reportFile = NodePath.join(
      dir,
      dryRun ? "import-report-dry-run.json" : "import-report.json",
    );
    NodeFs.writeFileSync(reportFile, JSON.stringify({ host, ...report }, null, 2), {
      mode: 0o600,
    });
    yield* Console.log(reportText(report, host, reportFile));
  }),
).pipe(Command.withDescription("Load the sales team's Notion CRM export into RL One"));

const failed = explain("import-notion");

importNotion.pipe(
  Command.run({ version: "1.0.0" }),
  Effect.catchTags({
    Refused: (e) => failed(e.message),
    NotionImportError: (e) => failed(e.message),
  }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
