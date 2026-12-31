/**
 * Renders the price increase letters PDF of every made-up ZZ letter in letter-fixtures.ts, to
 * look at a change to the letters PDF or the kit without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-increase-letters.tsx [outDir]
 *
 * Writes `<fixture>.pdf` to outDir (default: a folder in the system's temp directory) and says
 * how each letter was set. Never point it at real data: the repository is public.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lettersPdfFile } from "../../src/components/quotes/increases/pdf/letter-pdf-file.tsx";
import { company } from "./invoice-fixtures.ts";
import { letterFixtures } from "./letter-fixtures.ts";
import { registerNodePdfFonts } from "./node-fonts.ts";

const outDir = process.argv[2] ?? join(tmpdir(), "rl-one-letters-pdf");
mkdirSync(outDir, { recursive: true });
registerNodePdfFonts();

for (const fixture of letterFixtures()) {
  const started = performance.now();
  const file = await lettersPdfFile({
    letters: fixture.letters,
    signedBy: "Zz Example Signer",
    printedOn: "2026-12-29",
    company,
  });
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
