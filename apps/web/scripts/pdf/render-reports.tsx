/**
 * Renders the report and list PDFs of every made-up ZZ fixture in report-fixtures.ts, to look at a change without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-reports.tsx [outDir] [fixture…]
 *
 * Never point it at real data: the repository is public.
 */
import {
  balanceListPdfFile,
  machineJobsPdfFile,
  morningPdfFile,
  reportPdfFile,
  stocktakePdfFile,
  workToPdfFile,
} from "../../src/components/pdf/report/report-pdf-file.tsx";
import { drawsTo } from "./draw.ts";
import { type ReportFixture, reportFixtures } from "./report-fixtures.ts";

const draw = drawsTo("report");
const only = process.argv.slice(3);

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

for (const fixture of reportFixtures())
  if (only.length === 0 || only.includes(fixture.name))
    await draw(fixture.name, () => make(fixture));
