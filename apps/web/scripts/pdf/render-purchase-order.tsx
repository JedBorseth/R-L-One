/**
 * Renders the purchase order PDF of every made-up ZZ order in po-fixtures.ts, to look at a
 * change to the PO PDF or the kit without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-purchase-order.tsx [outDir]
 *
 * Writes `<fixture>.pdf` to outDir (default: a folder in the system's temp directory) and says
 * how each order was set. Never point it at real data: the repository is public.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { purchaseOrdersPdfFile } from "../../src/components/purchasing/pdf/po-pdf-file.tsx";
import { registerNodePdfFonts } from "./node-fonts.ts";
import { poFixtures } from "./po-fixtures.ts";

const outDir = process.argv[2] ?? join(tmpdir(), "rl-one-po-pdf");
mkdirSync(outDir, { recursive: true });
registerNodePdfFonts();

for (const fixture of poFixtures()) {
  const started = performance.now();
  const file = await purchaseOrdersPdfFile(fixture.inputs);
  if (file === null) continue;
  const path = join(outDir, `${fixture.name}.pdf`);
  writeFileSync(path, new Uint8Array(await file.blob.arrayBuffer()));
  const how = file.fits
    .map(
      (f) =>
        `${f.fills.length}p @ ${f.scale}${f.tight ? " tight" : ""}${
          f.paged ? ` carry ${f.carry}${f.loose ? " loose" : ""}; fills ${f.fills.join("/")}` : ""
        } (${f.tries} renders)`,
    )
    .join(", ");
  console.log(
    `${path}: ${file.pageCount} pages; ${how}; ${Math.round(performance.now() - started)} ms`,
  );
}
