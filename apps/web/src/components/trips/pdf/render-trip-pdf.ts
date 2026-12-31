import { registerBrowserPdfFonts } from "@/components/pdf/kit/fonts-browser";
import type { TripPdf } from "./trip-pdf-doc";
import { tripPdfFile, tripsPdfFile } from "./trip-pdf-file";

/**
 * The browser's way in to the transport paperwork PDFs, loaded only when a print page asks
 * for one (use-trip-pdf.ts `import()`s it), so react-pdf stays out of every other page.
 */
export const renderTripPdf = async (doc: TripPdf) => {
  registerBrowserPdfFonts();
  return tripPdfFile(doc);
};

export const renderTripsPdf = async (title: string, docs: ReadonlyArray<TripPdf>) => {
  registerBrowserPdfFonts();
  return tripsPdfFile(title, docs);
};
