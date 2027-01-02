/**
 * Renders the customer's copy PDF of every made-up ZZ quote in quote-fixtures.ts, to look at a change without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-quote.tsx [outDir]
 *
 * Never point it at real data: the repository is public.
 */
import { quotePdfFile } from "../../src/components/quotes/pdf/quote-pdf-file.tsx";
import { drawsTo, fitted } from "./draw.ts";
import { quoteFixtures } from "./quote-fixtures.ts";

const draw = drawsTo("quote");

for (const { name, input } of quoteFixtures()) await draw(name, () => quotePdfFile(input), fitted);
