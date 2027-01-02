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

import { createRequire } from "node:module";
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
import { drawsTo } from "./draw.ts";
import * as fx from "./production-fixtures.ts";

const draw = drawsTo("production");
registerExtraBold((file) => createRequire(import.meta.url).resolve(file));
const only = process.env.ONLY?.split(",");

interface Made {
  readonly blob: Blob;
  readonly pageCount: number;
  readonly how?: ReadonlyArray<string>;
}

const docketInput = (sheet: DocketInput["sheet"], extra: Partial<DocketInput> = {}) =>
  ({ sheet, flags: fx.flagsOf(sheet), ...extra }) satisfies DocketInput;

/** A docket that prints on one page. */
const onePage = (name: string, sheet: DocketInput["sheet"], extra: Partial<DocketInput> = {}) => ({
  name: `docket-${name}`,
  expected: 1,
  make: () => dockets([docketInput(sheet, extra)]),
});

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
  onePage("plain-rsc", fx.plainRsc),
  onePage("printed", fx.printedBox),
  { name: "docket-laminated", expected: 2, make: () => dockets([docketInput(fx.laminatedBox)]) },
  onePage("die-cut", fx.dieCutMailer),
  onePage("die-cut-4", fx.dieCutFourOut),
  onePage("die-cut-see-cad", fx.dieCutFourOut, { seeCad: true }),
  onePage("die-cut-1", fx.dieCutOneOut),
  onePage("die-cut-pad", fx.dieCutPad),
  onePage("die-wrong-out", fx.dieCutWrongOut),
  onePage(
    "die-cutter-not-known",
    new JobSheet({ ...fx.dieCutWrongOut, dieCutUnknown: ["ZZGUL", "ZZGL1", "ZZSLI"] }),
  ),
  onePage(
    "long-not-known",
    new JobSheet({ ...fx.dieCutLong, dieCutStep: false, dieCutUnknown: ["ZZPRESS"] }),
  ),
  {
    name: "docket-laminated-die-cut",
    expected: 2,
    make: () => dockets([docketInput(fx.laminatedDieCut)]),
  },
  onePage("see-cad", fx.printedBox, { seeCad: true }),
  onePage("pad", fx.padSheet),
  onePage("partition", fx.partition),
  onePage("partition-together", fx.partitionTogether),
  onePage("partition-die-cut", fx.partitionDieCut),
  onePage("partition-no-pieces", fx.partitionNoPieces),
  onePage("no-blank", fx.noBlank),
  onePage("half-slotted", fx.halfSlotted),
  onePage("extra-score", fx.extraScore),
  onePage("old-pad", fx.oldPad),
  onePage("old-kit", fx.oldKit),
  onePage("three-layers", fx.threeLayers),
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

for (const { name, expected, make } of fixtures) {
  if (only && !only.includes(name)) continue;
  const made = await draw(name, make, ({ pageCount }) =>
    pageCount === expected ? "ok" : `FAIL, expected ${expected}`,
  );
  if (made?.pageCount !== expected) process.exitCode = 1;
  for (const line of made?.how ?? []) console.log(`       ${line}`);
}
