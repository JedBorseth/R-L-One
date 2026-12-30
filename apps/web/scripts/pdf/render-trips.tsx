/**
 * Renders the transport paperwork PDFs from the made-up ZZ trips in trip-fixtures.ts, to look
 * at a change to them or to the kit without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-trips.tsx [outDir]
 *
 * Writes the pick and drop lists of a short and a long trip and the collection sheets (the whole
 * trip's and one supplier's) to outDir (default: a folder in the system's temp directory), and
 * says how each was set to fit its one page. Never point it at real data: the repository is
 * public.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TripPdf } from "../../src/components/trips/pdf/trip-pdf-doc.ts";
import { tripPdfFile } from "../../src/components/trips/pdf/trip-pdf-file.tsx";
import { registerNodePdfFonts } from "./node-fonts.ts";
import { collectionTrip, longTrip, shortTrip } from "./trip-fixtures.ts";

const outDir = process.argv[2] ?? join(tmpdir(), "rl-one-trip-pdf");
mkdirSync(outDir, { recursive: true });
registerNodePdfFonts();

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

for (const [name, doc] of documents) {
  const started = performance.now();
  const file = await tripPdfFile(doc);
  const path = join(outDir, `${name}.pdf`);
  writeFileSync(path, new Uint8Array(await file.blob.arrayBuffer()));
  const { scale, tight, readable } = file.fit;
  console.log(
    `${path}: ${file.pageCount} page(s) @ ${scale}${tight ? " tight" : ""}${
      readable ? "" : " (below readable)"
    }; ${file.renders} renders, ${Math.round(performance.now() - started)} ms`,
  );
}
