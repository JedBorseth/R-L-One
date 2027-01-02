/**
 * Renders the transport paperwork PDFs from the made-up ZZ trips in trip-fixtures.ts, to look at a change without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-trips.tsx [outDir]
 *
 * The pick and drop lists of a short and a long trip, and the collection sheets (the whole
 * trip's and one supplier's). Never point it at real data: the repository is public.
 */
import type { TripPdf } from "../../src/components/trips/pdf/trip-pdf-doc.ts";
import { tripPdfFile } from "../../src/components/trips/pdf/trip-pdf-file.tsx";
import { drawsTo, fitted } from "./draw.ts";
import { collectionTrip, longTrip, shortTrip } from "./trip-fixtures.ts";

const draw = drawsTo("trip");

const documents: ReadonlyArray<readonly [string, TripPdf]> = [
  ["pick-list-short", { kind: "pick", sheet: shortTrip }],
  ["drop-list-short", { kind: "drop", sheet: shortTrip }],
  ["pick-list-long", { kind: "pick", sheet: longTrip }],
  ["drop-list-long", { kind: "drop", sheet: longTrip }],
  ["collection-sheet", { kind: "collection", trip: collectionTrip }],
  [
    "collection-sheet-supplier",
    { kind: "collection", trip: collectionTrip, supplierCode: "ZZSUP1" },
  ],
];

for (const [name, doc] of documents) await draw(name, () => tripPdfFile(doc), fitted);
