/**
 * Renders the acknowledgement PDF of every made-up ZZ acknowledgement, each alone and all as one batch, to look at a change without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-acknowledgement.tsx [outDir]
 *
 * Never point it at real data: the repository is public.
 */
import { createRequire } from "node:module";
import { acknowledgementPdfFile } from "../../src/components/orders/pdf/acknowledgement-pdf-file.tsx";
import { registerPdfItalic } from "../../src/components/pdf/kit/fonts-italic.ts";
import { FIXTURES } from "./acknowledgement-fixtures.ts";
import { drawsTo, fitted } from "./draw.ts";
import { company } from "./invoice-fixtures.ts";

const draw = drawsTo("acknowledgement");
registerPdfItalic((file) => createRequire(import.meta.url).resolve(file));

const runs = [
  ...Object.entries(FIXTURES).map(([name, ack]) => ({ name, acks: [ack] })),
  { name: "batch", acks: Object.values(FIXTURES) },
];
for (const { name, acks } of runs)
  await draw(name, () => acknowledgementPdfFile(acks, company), fitted);
