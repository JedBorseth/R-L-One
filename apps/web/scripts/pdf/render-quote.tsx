/**
 * Renders the customer's copy PDF of every made-up ZZ quote in quote-fixtures.ts, to look at
 * a change to the quote PDF or the kit without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-quote.tsx [outDir]
 *
 * Writes `<fixture>.pdf` to outDir (default: a folder in the system's temp directory) and says
 * how each quote was set. Never point it at real data: the repository is public.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { quotePdfFile } from "../../src/components/quotes/pdf/quote-pdf-file.tsx";
import { registerNodePdfFonts } from "./node-fonts.ts";
import { quoteFixtures } from "./quote-fixtures.ts";

const outDir = process.argv[2] ?? join(tmpdir(), "rl-one-quote-pdf");
mkdirSync(outDir, { recursive: true });
registerNodePdfFonts();

for (const fixture of quoteFixtures()) {
  const started = performance.now();
  const file = await quotePdfFile(fixture.input);
  if (file === null) continue;
  const path = join(outDir, `${fixture.name}.pdf`);
  writeFileSync(path, new Uint8Array(await file.blob.arrayBuffer()));
  const how = file.fits
    .map(
      (f) =>
        `${f.fills.length}p @ ${f.scale}${f.tight ? " tight" : ""}${
          f.fills.length > 1
            ? ` carry ${f.carry}${f.split === null ? "" : `, split item ${f.split}`}; fills ${f.fills.join("/")}`
            : ""
        } (${f.tries} renders)`,
    )
    .join(", ");
  console.log(
    `${path}: ${file.pageCount} pages, ${file.blob.size} bytes; ${how}; ${Math.round(performance.now() - started)} ms`,
  );
}
