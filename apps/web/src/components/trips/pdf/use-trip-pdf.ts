import { type PdfState, useMadePdf } from "@/components/pdf/pdf-view";
import type { TripPdf } from "./trip-pdf-doc";

/**
 * A trip sheet's PDF in the browser. This module stays light: react-pdf and the fonts load only
 * when a PDF is made (render-trip-pdf.ts, `import()`ed here).
 */

const makeTripPdf = async (doc: TripPdf) => {
  const { renderTripPdf } = await import("./render-trip-pdf");
  return renderTripPdf(doc);
};

/** The PDF of `doc` (null while its data loads), made again whenever `doc` changes. */
export const useTripPdf = (doc: TripPdf | null): PdfState => useMadePdf(doc, makeTripPdf);
