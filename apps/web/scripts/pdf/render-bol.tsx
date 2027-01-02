/**
 * Renders the BOL and draft BOL PDFs of every made-up ZZ fixture in bol-fixtures.ts, to look at a
 * change to them or the kit without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-bol.tsx [outDir]
 *
 * Writes `<fixture>.pdf` to outDir (default: a folder in the system's temp directory) and says
 * how each was set. Never point it at real data: the repository is public.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DespatchDetail } from "@rl-one/domain";
import { bolPdfFile, draftBolPdfFile } from "../../src/components/despatch/pdf/bol-pdf-file.tsx";
import type { Fitted } from "../../src/components/pdf/kit/fit.ts";
import type { TableFit } from "../../src/components/pdf/kit/fit-table.ts";
import * as fx from "./bol-fixtures.ts";
import { registerNodePdfFonts } from "./node-fonts.ts";

const outDir = process.argv[2] ?? join(tmpdir(), "rl-one-bol-pdf");
mkdirSync(outDir, { recursive: true });
registerNodePdfFonts();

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

const how = (f: Fitted<TableFit>) =>
  `${f.fills.length}p @ ${f.scale}${f.tight ? " tight" : ""}${
    f.paged ? `, keep ${f.carry}; fills ${f.fills.join("/")}` : ""
  }`;

const write = async (name: string, blob: Blob, pageCount: number, detail: string, at: number) => {
  const path = join(outDir, `${name}.pdf`);
  writeFileSync(path, new Uint8Array(await blob.arrayBuffer()));
  console.log(
    `${path}: ${pageCount} pages, ${blob.size} bytes; ${detail}; ${Math.round(performance.now() - at)} ms`,
  );
};

for (const [name, despatches] of bols) {
  const started = performance.now();
  const file = await bolPdfFile(despatches, fx.company);
  if (file === null) continue;
  await write(name, file.blob, file.pageCount, file.fits.map(how).join(", "), started);
}

for (const [name, draft] of [
  ["draft-bol", fx.draftBol],
  ["draft-bol-long", fx.longDraftBol],
] as const) {
  const started = performance.now();
  const file = await draftBolPdfFile(draft);
  const detail = `1 page @ ${file.fit.scale}${file.fit.tight ? " tight" : ""}`;
  await write(name, file.blob, file.pageCount, detail, started);
}
