import type { PdfMade } from "@/components/pdf/kit/print-view";
import type * as FilesModule from "./pdf/production-pdf-files";

/**
 * The production paperwork PDFs, for the print pages: each loads react-pdf and the documents
 * only when it is called (pdf/render-production-pdf.ts, `import()`ed here), so this module is
 * light enough for any page.
 */

type Files = typeof FilesModule;

const files = async (): Promise<Files> =>
  (await import("./pdf/render-production-pdf")).productionPdfFiles();

export const makeJobSheetsPdf = async (
  ...args: Parameters<Files["jobSheetsPdfFile"]>
): Promise<PdfMade> => (await files()).jobSheetsPdfFile(...args);

export const makePalletLabelsPdf = async (
  ...args: Parameters<Files["palletLabelsPdfFile"]>
): Promise<PdfMade> => (await files()).palletLabelsPdfFile(...args);

export const makeReceiptTagsPdf = async (
  ...args: Parameters<Files["receiptTagsPdfFile"]>
): Promise<PdfMade> => (await files()).receiptTagsPdfFile(...args);

export const makeLoadTagsPdf = async (
  ...args: Parameters<Files["loadTagsPdfFile"]>
): Promise<PdfMade> => (await files()).loadTagsPdfFile(...args);

export const makeProductionTagsPdf = async (
  ...args: Parameters<Files["productionTagsPdfFile"]>
): Promise<PdfMade> => (await files()).productionTagsPdfFile(...args);
