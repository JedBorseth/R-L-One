import { type Fit, fitAlwaysOnePage } from "@/components/pdf/kit/fit";
import { renderPdf } from "@/components/pdf/kit/layout";
import type { ReportPrint } from "@/components/report/report-print";
import { formatDate, todayIso } from "@/lib/format";
import { type BalanceListPrint, balanceListSheets } from "./balance-list-pdf";
import { CountSheetsPdf, type CountSheetsPrint } from "./count-sheets-pdf";
import { type MorningPrint, MorningSheetPdf } from "./morning-pdf";
import {
  type MachineJobsPrint,
  machineJobsSheets,
  type WorkToPrint,
  workToSheets,
} from "./production-lists";
import { ReportPdf } from "./report-pdf";
import { ListSheetPdf, type ListSheets } from "./sheet-pdf";
import { StocktakePdf, type StocktakePrint } from "./stocktake-pdf";

/**
 * The report and list PDFs, made from what their screens hold. The fonts must be registered
 * first (kit/fonts-browser.ts in the browser, scripts/pdf/node-fonts.ts in Node).
 */

/** A report as a PDF; `printedOn` is today by default. */
export const reportPdfFile = (report: ReportPrint, printedOn: string = formatDate(todayIso())) =>
  renderPdf((onLayout) => <ReportPdf report={report} printedOn={printedOn} onLayout={onLayout} />);

/** A stocktake's count sheets, to write the counts on. */
export const countSheetsPdfFile = (print: CountSheetsPrint) =>
  renderPdf((onLayout) => <CountSheetsPdf print={print} onLayout={onLayout} />);

/** A stocktake as its screen has it: what is counted, and what it is worth. */
export const stocktakePdfFile = (print: StocktakePrint) =>
  renderPdf((onLayout) => <StocktakePdf print={print} onLayout={onLayout} />);

const listsPdfFile = <T,>(lists: ListSheets<T>) =>
  renderPdf((onLayout) => <ListSheetPdf {...lists} onLayout={onLayout} />);

/** A machine's outstanding jobs (Bookings › Print). */
export const machineJobsPdfFile = (print: MachineJobsPrint) =>
  listsPdfFile(machineJobsSheets(print));

/** A day's work-to lists. */
export const workToPdfFile = (print: WorkToPrint) => listsPdfFile(workToSheets(print));

/** Shipping's balance list. */
export const balanceListPdfFile = (print: BalanceListPrint) =>
  listsPdfFile(balanceListSheets(print));

/** Planning's morning sheet: floor paperwork, so always one page (kit/fit.ts). */
export const morningPdfFile = async (print: MorningPrint) => {
  const at = (fit: Fit) =>
    renderPdf((onLayout) => <MorningSheetPdf print={print} fit={fit} onLayout={onLayout} />);
  return at(await fitAlwaysOnePage(async (fit) => (await at(fit)).pages));
};
