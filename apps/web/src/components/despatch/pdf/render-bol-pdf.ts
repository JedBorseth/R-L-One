import type { CompanySettings, DespatchDetail, DraftDespatch } from "@rl-one/domain";
import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
import type { PdfMade } from "@/components/pdf/kit/viewer";
import { bolPdfFile, draftBolPdfFile } from "./bol-pdf-file";

/**
 * The browser's way in to the BOL PDFs, loaded only when a print page makes one
 * (bol-pdf-view.tsx `import()`s it), so react-pdf stays out of every other page.
 */

export const renderBolPdf = async (
  despatches: ReadonlyArray<DespatchDetail>,
  company: CompanySettings | null,
  customs?: boolean,
): Promise<PdfMade> => {
  registerBrowserPdfFonts();
  const file = await bolPdfFile(despatches, company, customs);
  if (file === null) throw new Error("There is no BOL to print");
  return { blob: file.blob, pageCount: file.pageCount };
};

export const renderDraftBolPdf = async (draft: DraftDespatch): Promise<PdfMade> => {
  registerBrowserPdfFonts();
  const file = await draftBolPdfFile(draft);
  return { blob: file.blob, pageCount: file.pageCount };
};
