/**
 * Renders the purchase order PDF of every made-up ZZ order in po-fixtures.ts, to look at a change without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-purchase-order.tsx [outDir]
 *
 * Never point it at real data: the repository is public.
 */
import { purchaseOrdersPdfFile } from "../../src/components/purchasing/pdf/po-pdf-file.tsx";
import { drawsTo, fitted } from "./draw.ts";
import { poFixtures } from "./po-fixtures.ts";

const draw = drawsTo("po");

for (const { name, inputs } of poFixtures())
  await draw(name, () => purchaseOrdersPdfFile(inputs), fitted);
