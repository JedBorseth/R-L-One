/**
 * Renders the price increase letters PDF of every made-up ZZ letter in letter-fixtures.ts, to look at a change without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-increase-letters.tsx [outDir]
 *
 * Never point it at real data: the repository is public.
 */
import { lettersPdfFile } from "../../src/components/quotes/increases/pdf/letter-pdf-file.tsx";
import { drawsTo, fitted } from "./draw.ts";
import { company } from "./invoice-fixtures.ts";
import { letterFixtures } from "./letter-fixtures.ts";

const draw = drawsTo("letters");

const signed = { signedBy: "Zz Example Signer", printedOn: "2026-12-29", company };
for (const { name, letters } of letterFixtures())
  await draw(name, () => lettersPdfFile({ letters, ...signed }), fitted);
