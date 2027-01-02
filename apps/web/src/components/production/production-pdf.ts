import type { PdfMade } from "@/components/pdf/kit/print-view";
import type * as FilesModule from "./pdf/production-pdf-files";

/** The production paperwork PDFs: react-pdf and the documents load only when one is made. */

type Files = typeof FilesModule;

const lazily =
  <Args extends ReadonlyArray<unknown>>(
    pick: (files: Files) => (...args: Args) => Promise<PdfMade>,
  ) =>
  async (...args: Args) =>
    pick((await import("./pdf/render-production-pdf")).productionPdfFiles())(...args);

export const makeJobSheetsPdf = lazily((files) => files.jobSheetsPdfFile);
export const makePalletLabelsPdf = lazily((files) => files.palletLabelsPdfFile);
export const makeReceiptTagsPdf = lazily((files) => files.receiptTagsPdfFile);
export const makeLoadTagsPdf = lazily((files) => files.loadTagsPdfFile);
export const makeProductionTagsPdf = lazily((files) => files.productionTagsPdfFile);
