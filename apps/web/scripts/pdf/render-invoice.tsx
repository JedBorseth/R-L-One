/**
 * Renders the invoice PDF of every made-up ZZ invoice, each alone and all as one batch (plain and marked "Copy"), to look at a change without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-invoice.tsx [outDir]
 *
 * Never point it at real data: the repository is public.
 */
import { invoicePdfFile } from "../../src/components/invoices/pdf/invoice-pdf-file.tsx";
import { drawsTo, fitted } from "./draw.ts";
import { company, INVOICE_FIXTURES } from "./invoice-fixtures.ts";

const draw = drawsTo("invoice");

for (const { name, invoice, company, copy = false } of INVOICE_FIXTURES)
  await draw(name, () => invoicePdfFile({ invoices: [invoice], company, copy }), fitted);

const invoices = INVOICE_FIXTURES.filter((f) => !f.copy && f.company !== null).map(
  (f) => f.invoice,
);
await draw("batch", () => invoicePdfFile({ invoices, company, copy: false }), fitted);
await draw("batch-copy", () => invoicePdfFile({ invoices, company, copy: true }), fitted);
