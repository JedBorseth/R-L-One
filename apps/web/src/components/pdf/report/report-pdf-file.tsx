import type { ReactElement } from "react";
import type { Fit } from "@/components/pdf/kit/fit";
import { type OnLayout, renderPdf } from "@/components/pdf/kit/layout";
import { fitAlwaysOnePage } from "@/components/pdf/kit/one-page";
import { px } from "@/components/pdf/kit/theme";
import type { MadePdf } from "@/components/pdf/pdf-view";
import type { ReportPrint } from "@/components/report/report-print";
import { formatDate, todayIso } from "@/lib/format";
import { BalanceListPdf, type BalanceListPrint } from "./balance-list-pdf";
import { CountSheetsPdf, type CountSheetsPrint } from "./count-sheets-pdf";
import { type MorningPrint, MorningSheetPdf } from "./morning-pdf";
import {
  MachineJobsPdf,
  type MachineJobsPrint,
  WorkToPdf,
  type WorkToPrint,
} from "./production-lists";
import { ReportPdf } from "./report-pdf";
import { StocktakePdf, type StocktakePrint } from "./stocktake-pdf";

/**
 * The report and list PDFs, made from what their screens hold. The fonts must be registered
 * first (kit/fonts-browser.ts in the browser, scripts/pdf/node-fonts.ts in Node).
 */

const made = async (doc: (onLayout: OnLayout) => ReactElement): Promise<MadePdf> => {
  const { blob, pages } = await renderPdf(doc);
  return { blob, pageCount: pages.length };
};

/** A report as a PDF; `printedOn` is today by default. */
export const reportPdfFile = (report: ReportPrint, printedOn: string = formatDate(todayIso())) =>
  made((onLayout) => <ReportPdf report={report} printedOn={printedOn} onLayout={onLayout} />);

/** A stocktake's count sheets, to write the counts on. */
export const countSheetsPdfFile = (print: CountSheetsPrint) =>
  made((onLayout) => <CountSheetsPdf print={print} onLayout={onLayout} />);

/** A stocktake as its screen has it: what is counted, and what it is worth. */
export const stocktakePdfFile = (print: StocktakePrint) =>
  made((onLayout) => <StocktakePdf print={print} onLayout={onLayout} />);

/** A machine's outstanding jobs (Bookings › Print). */
export const machineJobsPdfFile = (print: MachineJobsPrint) =>
  made((onLayout) => <MachineJobsPdf print={print} onLayout={onLayout} />);

/** A day's work-to lists. */
export const workToPdfFile = (print: WorkToPrint) =>
  made((onLayout) => <WorkToPdf print={print} onLayout={onLayout} />);

/** Shipping's balance list. */
export const balanceListPdfFile = (print: BalanceListPrint) =>
  made((onLayout) => <BalanceListPdf print={print} onLayout={onLayout} />);

/**
 * Planning's morning sheet: floor paperwork, so always one page (kit/one-page.ts): full size
 * when it fits, else with its rows taken in, else set as large as fits.
 */
export const morningPdfFile = async (print: MorningPrint): Promise<MadePdf> => {
  const at = (fit: Fit) =>
    renderPdf((onLayout) => <MorningSheetPdf print={print} fit={fit} onLayout={onLayout} />);
  // The smallest text: a note, 10 px.
  const fit = await fitAlwaysOnePage(async (f) => (await at(f)).pages, px(10));
  return { blob: (await at(fit)).blob, pageCount: 1 };
};
