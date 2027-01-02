import { type Fit, fitAlwaysOnePage, fitDocuments, isOnePage } from "@/components/pdf/kit/fit";
import { PdfDocument } from "@/components/pdf/kit/page";
import { SheetPage } from "@/components/pdf/kit/parts";
import { LEADING } from "@/components/pdf/kit/theme";
import { CollectionSheet } from "./collection-sheet-pdf";
import { type TripPdf, tripPdfTitle } from "./trip-pdf-doc";
import { DropList, PickList } from "./trip-sheet-pdf";

/**
 * The transport paperwork as PDF files: a trip's pick list or drop list, or a collection trip's
 * collection sheet. Floor paperwork, so each is one letter page, always (kit/fit.ts).
 */

interface TripFit extends Fit {
  /** Too long even at the smallest: one page all the same, what runs off cut. */
  readonly cut?: boolean;
}

function TripPage({ doc, fit }: { readonly doc: TripPdf; readonly fit: TripFit }) {
  const { tight, cut = false } = fit;
  return (
    <SheetPage fit={fit} size={14} leading={LEADING.snug} onePage={cut}>
      {/* Collection first: "pick" | "drop" share one variant, which two checks can't narrow away. */}
      {doc.kind === "collection" ? (
        <CollectionSheet tight={tight} trip={doc.trip} supplierCode={doc.supplierCode} />
      ) : doc.kind === "pick" ? (
        <PickList tight={tight} sheet={doc.sheet} />
      ) : (
        <DropList tight={tight} sheet={doc.sheet} />
      )}
    </SheetPage>
  );
}

/** Several trips' sheets as one PDF, a page each, each set as it is when printed alone. */
export const tripsPdfFile = async (title: string, docs: ReadonlyArray<TripPdf>) => {
  const file = await fitDocuments<TripPdf, TripFit>(
    docs,
    (pages, onLayout) => (
      <PdfDocument title={title} onLayout={onLayout}>
        {pages.map(({ doc, fit }) => (
          <TripPage key={tripPdfTitle(doc)} doc={doc} fit={fit} />
        ))}
      </PdfDocument>
    ),
    async ({ pages, done }) => {
      const fit = await fitAlwaysOnePage(pages);
      return done(isOnePage(await pages(fit)) ? fit : { ...fit, cut: true });
    },
  );
  if (file === null) throw new Error("There is nothing to print");
  return file;
};

/** One sheet, and how it was set to fit. */
export const tripPdfFile = async (doc: TripPdf) => {
  const file = await tripsPdfFile(tripPdfTitle(doc), [doc]);
  return { ...file, fit: file.fits[0]! };
};
