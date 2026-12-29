/**
 * Renders the invoice PDF of every made-up ZZ invoice in invoice-fixtures.ts, each alone and
 * all of them as one batch (plain and marked "Copy"), to look at a change without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-invoice.tsx [outDir]
 *
 * Writes `<fixture>.pdf`, `batch.pdf` and `batch-copy.pdf` to outDir (default: a folder in the
 * system's temp directory) and says how each was set. Never point it at real data: the
 * repository is public.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { invoicePdfFile } from "../../src/components/invoices/pdf/invoice-pdf-file.tsx";
import { company, INVOICE_FIXTURES } from "./invoice-fixtures.ts";
import { registerNodePdfFonts } from "./node-fonts.ts";

const outDir = process.argv[2] ?? join(tmpdir(), "rl-one-invoice-pdf");
mkdirSync(outDir, { recursive: true });
registerNodePdfFonts();

const batch = INVOICE_FIXTURES.filter((f) => !f.copy && f.company !== null).map((f) => f.invoice);
const runs = [
  ...INVOICE_FIXTURES.map((f) => ({
    name: f.name,
    input: { invoices: [f.invoice], company: f.company, copy: f.copy ?? false },
  })),
  { name: "batch", input: { invoices: batch, company, copy: false } },
  { name: "batch-copy", input: { invoices: batch, company, copy: true } },
];
for (const { name, input } of runs) {
  const started = performance.now();
  const file = await invoicePdfFile(input);
  if (file === null) continue;
  const path = join(outDir, `${name}.pdf`);
  writeFileSync(path, new Uint8Array(await file.blob.arrayBuffer()));
  const how = file.fits
    .map((f) => `${f.scale}${f.tight ? " tight" : ""} carry ${f.carry}${f.loose ? " loose" : ""}`)
    .join(", ");
  console.log(
    `${name}.pdf: ${file.pageCount} pages; ${how}; ${Math.round(performance.now() - started)} ms`,
  );
}
