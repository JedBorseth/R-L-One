/**
 * Renders the BOL and draft BOL PDFs of every made-up ZZ fixture in bol-fixtures.ts, to look at a change without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-bol.tsx [outDir]
 *
 * Never point it at real data: the repository is public.
 */
import type { DespatchDetail } from "@rl-one/domain";
import { bolPdfFile, draftBolPdfFile } from "../../src/components/despatch/pdf/bol-pdf-file.tsx";
import * as fx from "./bol-fixtures.ts";
import { drawsTo, fitted } from "./draw.ts";

const draw = drawsTo("bol");

const bols: ReadonlyArray<readonly [string, ReadonlyArray<DespatchDetail>]> = [
  ["bol-standard", [fx.standardBol]],
  ["bol-2-lines", [fx.twoLineBol]],
  ["bol-12-lines", [fx.twelveLineBol]],
  ["bol-long", [fx.longBol]],
  ["bol-blind", [fx.blindBol]],
  ["bol-blind-long", [fx.longBlindBol]],
  ["bol-minimal", [fx.minimalBol]],
  ["bol-cross-border", [fx.crossBorderBol]],
  ["bol-batch", fx.batch],
];
for (const [name, despatches] of bols)
  await draw(name, () => bolPdfFile(despatches, fx.company), fitted);

for (const [name, draft] of [
  ["draft-bol", fx.draftBol],
  ["draft-bol-long", fx.longDraftBol],
] as const)
  await draw(
    name,
    () => draftBolPdfFile(draft),
    ({ fit }) => `1p @ ${fit.scale}${fit.tight ? " tight" : ""}`,
  );
