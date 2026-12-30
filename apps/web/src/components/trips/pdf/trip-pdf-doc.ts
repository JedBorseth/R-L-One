import { type CollectionTrip, type TripSheet, tripLabel } from "@rl-one/domain";
import { supplierCalls } from "@/components/trips/collection-calls";

/**
 * Which transport sheet to make, and what it is called. React-free and free of react-pdf, so
 * the print pages take it without loading the renderer (that waits for `import()`,
 * use-trip-pdf.ts).
 */

export type TripDocumentKind = "pick" | "drop";

export const TRIP_DOCUMENT_TITLES: Record<TripDocumentKind, string> = {
  pick: "Pick list",
  drop: "Drop list",
};

/** A trip's pick list or drop list, or a collection trip's collection sheet. */
export type TripPdf =
  | { readonly kind: TripDocumentKind; readonly sheet: TripSheet }
  | {
      readonly kind: "collection";
      readonly trip: CollectionTrip;
      /** One supplier's own sheet; the whole trip's without it. */
      readonly supplierCode?: string | undefined;
    };

/** The calls a collection sheet prints: the whole trip's, or one supplier's. */
export const sheetCalls = (trip: CollectionTrip, supplierCode?: string | undefined) =>
  // A call keeps its number on the trip on a supplier's own sheet: "call 3" is the truck's third.
  supplierCalls(trip.collections)
    .map((call, i) => ({ ...call, callNo: i + 1 }))
    .filter((c) => supplierCode === undefined || c.supplierCode === supplierCode);

/** The supplier of one supplier's own sheet; undefined on the whole trip's. */
export const sheetSupplierName = (trip: CollectionTrip, supplierCode?: string | undefined) =>
  supplierCode === undefined
    ? undefined
    : sheetCalls(trip, supplierCode).flatMap((c) => c.lines)[0]?.supplierName;

/** The PDF's title, and the name a download is given (without `.pdf`). */
export const tripPdfTitle = (doc: TripPdf) => {
  if (doc.kind !== "collection") {
    return `${TRIP_DOCUMENT_TITLES[doc.kind]} ${tripLabel(doc.sheet.trip.tripNo)}`;
  }
  const supplier = sheetSupplierName(doc.trip, doc.supplierCode);
  return `Collection sheet ${tripLabel(doc.trip.tripNo)}${supplier ? ` ${supplier}` : ""}`;
};
