import type { Fit } from "@/components/pdf/kit/fit";
import { type OnLayout, renderPdf } from "@/components/pdf/kit/layout";
import { fitAlwaysOnePage, type OnePageFit } from "@/components/pdf/kit/one-page";
import { PdfDocument, PdfPage } from "@/components/pdf/kit/page";
import { LEADING } from "@/components/pdf/kit/theme";
import { CollectionSheet } from "./collection-sheet-pdf";
import { type TripPdf, tripPdfTitle } from "./trip-pdf-doc";
import { BASE, SMALLEST_PT, sheetStyles } from "./trip-pdf-parts";
import { DropList, PickList } from "./trip-sheet-pdf";

/**
 * The transport paperwork as PDF files: a trip's pick list or drop list, or a collection
 * trip's collection sheet (the whole trip's or one supplier's). Floor paperwork, so each is
 * one letter page, always: full size when it fits, else its gaps taken in, else shrunk
 * (components/pdf/kit/one-page.ts). The fonts must be registered first.
 */

/** One of the sheets as a PDF document, set at `fit`. */
export function TripPdfDocument({
  doc,
  fit,
  onePage = false,
  onLayout,
}: {
  readonly doc: TripPdf;
  readonly fit: Fit;
  /** Keep it on one page, whatever runs off (the final render); free to run on when measuring. */
  readonly onePage?: boolean;
  readonly onLayout?: OnLayout | undefined;
}) {
  return (
    <PdfDocument title={tripPdfTitle(doc)} onLayout={onLayout}>
      <SheetPage doc={doc} fit={fit} onePage={onePage} />
    </PdfDocument>
  );
}

/** One sheet's page. */
function SheetPage({
  doc,
  fit,
  onePage,
}: {
  readonly doc: TripPdf;
  readonly fit: Fit;
  readonly onePage: boolean;
}) {
  const s = sheetStyles(fit.tight);
  return (
    <PdfPage fontSize={BASE * fit.scale} lineHeight={LEADING.snug} onePage={onePage}>
      {/* Collection first: "pick" | "drop" share one variant, which two checks can't narrow away. */}
      {doc.kind === "collection" ? (
        <CollectionSheet s={s} trip={doc.trip} supplierCode={doc.supplierCode} />
      ) : doc.kind === "pick" ? (
        <PickList s={s} sheet={doc.sheet} />
      ) : (
        <DropList s={s} sheet={doc.sheet} />
      )}
    </PdfPage>
  );
}

/** A made sheet: the PDF, its page count (1) and how it was set to fit. */
export interface TripPdfFile {
  readonly blob: Blob;
  readonly pageCount: number;
  readonly fit: OnePageFit;
  /** How many times it was rendered to find the fit. */
  readonly renders: number;
}

export const tripPdfFile = async (doc: TripPdf): Promise<TripPdfFile> => {
  // Each try is kept: the one that fits is the file, with no render more.
  const tries = new Map<string, Blob>();
  const key = (fit: Fit) => `${fit.scale}:${fit.tight}`;
  let renders = 0;
  const fit = await fitAlwaysOnePage(async (at) => {
    renders++;
    const { blob, pages } = await renderPdf((onLayout) => (
      <TripPdfDocument doc={doc} fit={at} onLayout={onLayout} />
    ));
    if (pages.length === 1 && !pages[0]?.overflow) tries.set(key(at), blob);
    return pages;
  }, SMALLEST_PT);
  const fitted = tries.get(key(fit));
  if (fitted) return { blob: fitted, pageCount: 1, fit, renders };
  // Too long even at the last resort: one page all the same, what runs off cut.
  const { blob, pages } = await renderPdf((onLayout) => (
    <TripPdfDocument doc={doc} fit={fit} onePage onLayout={onLayout} />
  ));
  return { blob, pageCount: pages.length, fit, renders: renders + 1 };
};

/** Several trips' sheets as one PDF, a page each, each set as it is when printed alone. */
export const tripsPdfFile = async (
  title: string,
  docs: ReadonlyArray<TripPdf>,
): Promise<{ readonly blob: Blob; readonly pageCount: number }> => {
  // One at a time: each fit renders several times, and renders share react-pdf's font cache.
  const pages: Array<{ readonly doc: TripPdf; readonly fit: Fit }> = [];
  for (const doc of docs) pages.push({ doc, fit: (await tripPdfFile(doc)).fit });
  const rendered = await renderPdf((onLayout) => (
    <PdfDocument title={title} onLayout={onLayout}>
      {pages.map(({ doc, fit }) => (
        <SheetPage key={tripPdfTitle(doc)} doc={doc} fit={fit} onePage />
      ))}
    </PdfDocument>
  ));
  return { blob: rendered.blob, pageCount: rendered.pages.length };
};
