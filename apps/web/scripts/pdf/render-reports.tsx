/**
 * Renders the report and list PDFs of every made-up ZZ fixture in report-fixtures.ts, to look
 * at a change to them or to the kit's table without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-reports.tsx [outDir] [fixture…]
 *
 * Writes `<fixture>.pdf` to outDir (default: a folder in the system's temp directory) and says
 * how many pages each took. Never point it at real data: the repository is public.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  balanceListPdfFile,
  machineJobsPdfFile,
  morningPdfFile,
  reportPdfFile,
  stocktakePdfFile,
  workToPdfFile,
} from "../../src/components/pdf/report/report-pdf-file.tsx";
import { registerNodePdfFonts } from "./node-fonts.ts";
import { type ReportFixture, reportFixtures } from "./report-fixtures.ts";

const [outArg, ...only] = process.argv.slice(2);
const outDir = outArg ?? join(tmpdir(), "rl-one-report-pdf");
mkdirSync(outDir, { recursive: true });
registerNodePdfFonts();

const make = (fixture: ReportFixture) => {
  switch (fixture.kind) {
    case "report":
      return reportPdfFile(fixture.print, "12/29/26");
    case "jobs":
      return machineJobsPdfFile(fixture.print);
    case "work-to":
      return workToPdfFile(fixture.print);
    case "stocktake":
      return stocktakePdfFile(fixture.print);
    case "balance":
      return balanceListPdfFile(fixture.print);
    case "morning":
      return morningPdfFile(fixture.print);
  }
};

for (const fixture of reportFixtures()) {
  if (only.length > 0 && !only.includes(fixture.name)) continue;
  const started = performance.now();
  const file = await make(fixture);
  const path = join(outDir, `${fixture.name}.pdf`);
  writeFileSync(path, new Uint8Array(await file.blob.arrayBuffer()));
  console.log(
    `${path}: ${file.pageCount} pages, ${file.blob.size} bytes; ${Math.round(performance.now() - started)} ms`,
  );
}
