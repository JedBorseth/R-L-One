/**
 * Renders the acknowledgement PDF of every made-up ZZ acknowledgement in
 * acknowledgement-fixtures.ts, each alone and all of them as one batch, to look at a change
 * without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-acknowledgement.tsx [outDir]
 *
 * Writes `<fixture>.pdf` and `batch.pdf` to outDir (default: a folder in the system's temp
 * directory) and says how each was set. Never point it at real data: the repository is public.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acknowledgementPdfFile } from "../../src/components/orders/pdf/acknowledgement-pdf-file.tsx";
import { registerPdfItalic } from "../../src/components/pdf/kit/fonts-italic.ts";
import { FIXTURES } from "./acknowledgement-fixtures.ts";
import { company } from "./invoice-fixtures.ts";
import { registerNodePdfFonts } from "./node-fonts.ts";

const outDir = process.argv[2] ?? join(tmpdir(), "rl-one-acknowledgement-pdf");
mkdirSync(outDir, { recursive: true });
registerNodePdfFonts();
registerPdfItalic((file) => createRequire(import.meta.url).resolve(file));

const runs = [
  ...Object.entries(FIXTURES).map(([name, ack]) => ({ name, acks: [ack] })),
  { name: "batch", acks: Object.values(FIXTURES) },
];
for (const { name, acks } of runs) {
  const started = performance.now();
  const file = await acknowledgementPdfFile(acks, company);
  if (file === null) continue;
  const path = join(outDir, `${name}.pdf`);
  writeFileSync(path, new Uint8Array(await file.blob.arrayBuffer()));
  const how = file.fits
    .map((f) => `${f.scale}${f.tight ? " tight" : ""}${f.carry ? ` carry ${f.carry}` : ""}`)
    .join(", ");
  console.log(
    `${path}: ${file.pageCount} pages; ${how}; ${Math.round(performance.now() - started)} ms`,
  );
}
