/**
 * Renders the production paperwork PDFs (job sheets, pallet labels, production tags) from the
 * made-up ZZ jobs in production-fixtures.ts, to look at a change without the app:
 *
 *   cd apps/web && node_modules/.bin/tsx scripts/pdf/render-production.tsx [outDir]
 *
 * Writes `<fixture>.pdf` to outDir (default: a folder in the system's temp directory), says how
 * each page was fitted, and fails when a fixture doesn't come out one page a document (a
 * laminated docket two). ONLY=name,name renders some fixtures. Never point it at real data:
 * the repository is public.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobSheet } from "@rl-one/domain";
import { registerExtraBold } from "../../src/components/pdf/kit/extrabold.ts";
import type { LabelPallet } from "../../src/components/production/pallet-label-run.ts";
import {
  type DocketInput,
  docketPages,
} from "../../src/components/production/pdf/job-sheet-pdf.tsx";
import type { PalletLabelOptions } from "../../src/components/production/pdf/pallet-labels-pdf.tsx";
import {
  jobSheetsPdfFile,
  palletLabelsPdfFile,
  productionTagsPdfFile,
  receiptTagsPdfFile,
} from "../../src/components/production/pdf/production-pdf-files.tsx";
import { registerNodePdfFonts } from "./node-fonts.ts";
import * as fx from "./production-fixtures.ts";

const outDir = process.argv[2] ?? join(tmpdir(), "rl-one-production-pdf");
mkdirSync(outDir, { recursive: true });
registerNodePdfFonts();
registerExtraBold((file) => createRequire(import.meta.url).resolve(file));
const only = process.env.ONLY?.split(",");

interface Made {
  readonly blob: Blob;
  readonly pageCount: number;
  readonly how?: ReadonlyArray<string>;
}

const docketInput = (sheet: DocketInput["sheet"], extra: Partial<DocketInput> = {}) =>
  ({ sheet, flags: fx.flagsOf(sheet), ...extra }) satisfies DocketInput;

const dockets = async (inputs: ReadonlyArray<DocketInput>): Promise<Made> => {
  const file = await jobSheetsPdfFile(inputs);
  return {
    ...file,
    how: file.dockets.flatMap((d) =>
      Object.entries(d.fit ?? {}).map(
        ([page, f]) => `${d.sheet.woNo} ${page}: zoom ${f.zoom}, drawings ≤ ${f.figureMax}px`,
      ),
    ),
  };
};

const labels = (pallets: ReadonlyArray<LabelPallet>, options: PalletLabelOptions = {}) =>
  palletLabelsPdfFile(fx.labelSheet, { pallets, all: fx.labelPallets, copies: 1 }, options);

const tagQuantities = [1000, 1000, 980, null];

const fixtures: ReadonlyArray<{
  readonly name: string;
  readonly expected: number;
  readonly make: () => Promise<Made>;
}> = [
  { name: "docket-plain-rsc", expected: 1, make: () => dockets([docketInput(fx.plainRsc)]) },
  { name: "docket-printed", expected: 1, make: () => dockets([docketInput(fx.printedBox)]) },
  { name: "docket-laminated", expected: 2, make: () => dockets([docketInput(fx.laminatedBox)]) },
  { name: "docket-die-cut", expected: 1, make: () => dockets([docketInput(fx.dieCutMailer)]) },
  { name: "docket-die-cut-4", expected: 1, make: () => dockets([docketInput(fx.dieCutFourOut)]) },
  {
    name: "docket-die-cut-see-cad",
    expected: 1,
    make: () => dockets([docketInput(fx.dieCutFourOut, { seeCad: true })]),
  },
  { name: "docket-die-cut-1", expected: 1, make: () => dockets([docketInput(fx.dieCutOneOut)]) },
  { name: "docket-die-cut-pad", expected: 1, make: () => dockets([docketInput(fx.dieCutPad)]) },
  {
    name: "docket-die-wrong-out",
    expected: 1,
    make: () => dockets([docketInput(fx.dieCutWrongOut)]),
  },
  {
    name: "docket-die-cutter-not-known",
    expected: 1,
    make: () =>
      dockets([
        docketInput(
          new JobSheet({ ...fx.dieCutWrongOut, dieCutUnknown: ["ZZGUL", "ZZGL1", "ZZSLI"] }),
        ),
      ]),
  },
  {
    name: "docket-long-not-known",
    expected: 1,
    make: () =>
      dockets([
        docketInput(
          new JobSheet({ ...fx.dieCutLong, dieCutStep: false, dieCutUnknown: ["ZZPRESS"] }),
        ),
      ]),
  },
  {
    name: "docket-laminated-die-cut",
    expected: 2,
    make: () => dockets([docketInput(fx.laminatedDieCut)]),
  },
  {
    name: "docket-see-cad",
    expected: 1,
    make: () => dockets([docketInput(fx.printedBox, { seeCad: true })]),
  },
  { name: "docket-pad", expected: 1, make: () => dockets([docketInput(fx.padSheet)]) },
  { name: "docket-partition", expected: 1, make: () => dockets([docketInput(fx.partition)]) },
  {
    name: "docket-partition-together",
    expected: 1,
    make: () => dockets([docketInput(fx.partitionTogether)]),
  },
  {
    name: "docket-partition-die-cut",
    expected: 1,
    make: () => dockets([docketInput(fx.partitionDieCut)]),
  },
  {
    name: "docket-partition-no-pieces",
    expected: 1,
    make: () => dockets([docketInput(fx.partitionNoPieces)]),
  },
  { name: "docket-no-blank", expected: 1, make: () => dockets([docketInput(fx.noBlank)]) },
  { name: "docket-half-slotted", expected: 1, make: () => dockets([docketInput(fx.halfSlotted)]) },
  { name: "docket-extra-score", expected: 1, make: () => dockets([docketInput(fx.extraScore)]) },
  { name: "docket-old-pad", expected: 1, make: () => dockets([docketInput(fx.oldPad)]) },
  { name: "docket-old-kit", expected: 1, make: () => dockets([docketInput(fx.oldKit)]) },
  { name: "docket-three-layers", expected: 1, make: () => dockets([docketInput(fx.threeLayers)]) },
  {
    name: "docket-batch",
    expected: fx.batch.reduce((n, s) => n + docketPages(docketInput(s)).length, 0),
    make: () => dockets(fx.batch.map((s) => docketInput(s))),
  },
  { name: "pallet-labels-long-po", expected: 3, make: () => labels(fx.labelPallets) },
  {
    name: "pallet-labels-options",
    expected: 1,
    make: () =>
      labels(fx.labelPallets.slice(0, 1), {
        address: "customer",
        supplier: fx.labelSheet.supplierOrders[0] ?? null,
      }),
  },
  {
    name: "receipt-tags",
    expected: 2,
    make: () => {
      // Bought in for stock: no job, no order.
      const sheet = {
        ...fx.labelSheet,
        woNo: null,
        orderNo: null,
        lineNo: null,
        customerPo: "",
        received: true,
      };
      const pallets = fx.labelPallets.slice(0, 2);
      return receiptTagsPdfFile(
        "Load tags for goods received note 1",
        [{ sheet, pallets, all: pallets }],
        { supplier: { poNo: 70001, supplierName: "ZZ Supplier" } },
      );
    },
  },
  {
    name: "pallet-labels-blind",
    expected: 1,
    make: () => labels(fx.labelPallets.slice(2), { blind: true, blankAddress: true }),
  },
  {
    name: "production-tags",
    expected: tagQuantities.length,
    make: () => productionTagsPdfFile(fx.tagSheet, fx.flagsOf(fx.tagSheet), tagQuantities, 10),
  },
];

let failed = false;
for (const fixture of fixtures) {
  if (only && !only.includes(fixture.name)) continue;
  const started = performance.now();
  const file = await fixture.make();
  const path = join(outDir, `${fixture.name}.pdf`);
  writeFileSync(path, new Uint8Array(await file.blob.arrayBuffer()));
  const ok = file.pageCount === fixture.expected;
  if (!ok) failed = true;
  console.log(
    `${ok ? "ok  " : "FAIL"} ${path}: ${file.pageCount} pages (expected ${fixture.expected}); ${Math.round(performance.now() - started)} ms`,
  );
  for (const line of file.how ?? []) console.log(`       ${line}`);
}
if (failed) process.exit(1);
