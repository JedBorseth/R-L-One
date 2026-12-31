import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
import * as files from "./report-pdf-file";

/**
 * The browser's way in to the report and list PDFs, loaded only when a page asks for one
 * (`import()`ed by the Print buttons and print pages), so react-pdf (about 475 KB gzipped)
 * stays out of every other page's bundle. Each registers the fonts, then makes its PDF.
 */

const withFonts =
  <A extends ReadonlyArray<unknown>, R>(make: (...args: A) => R) =>
  (...args: A): R => {
    registerBrowserPdfFonts();
    return make(...args);
  };

export const renderReportPdf = withFonts(files.reportPdfFile);
export const renderCountSheetsPdf = withFonts(files.countSheetsPdfFile);
export const renderStocktakePdf = withFonts(files.stocktakePdfFile);
export const renderMachineJobsPdf = withFonts(files.machineJobsPdfFile);
export const renderWorkToPdf = withFonts(files.workToPdfFile);
export const renderBalanceListPdf = withFonts(files.balanceListPdfFile);
export const renderMorningPdf = withFonts(files.morningPdfFile);
