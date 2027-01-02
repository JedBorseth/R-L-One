import type { ItemFlag, JobSheet } from "@rl-one/domain";
import type { ReactElement } from "react";
import { type OnLayout, renderPdf } from "@/components/pdf/kit/layout";
import type { LabelPallet, LabelSheet } from "@/components/production/pallet-label-run";
import { fitDockets, fitPalletLabels, fitProductionTags } from "./fit";
import { type DocketInput, JobSheetsPdf } from "./job-sheet-pdf";
import {
  type LabelGroup,
  type LabelPrint,
  labelRun,
  type PalletLabelOptions,
  PalletLabelsPdf,
} from "./pallet-labels-pdf";
import { ProductionTagsPdf } from "./production-tag-pdf";

/**
 * The production paperwork as PDF files, each document fitted to its page (fit.tsx). The fonts
 * must be registered first (render-production-pdf.ts in the browser).
 */

export interface PdfFile {
  readonly blob: Blob;
  readonly pageCount: number;
}

const fileOf = async (draw: (onLayout: OnLayout) => ReactElement): Promise<PdfFile> => {
  const { blob, pages } = await renderPdf(draw);
  return { blob, pageCount: pages.length };
};

export const jobSheetsPdfFile = async (
  dockets: ReadonlyArray<DocketInput>,
  title?: string,
): Promise<PdfFile & { readonly dockets: ReadonlyArray<DocketInput> }> => {
  const fitted = await fitDockets(dockets);
  const file = await fileOf((onLayout) => (
    <JobSheetsPdf dockets={fitted} title={title} onLayout={onLayout} />
  ));
  return { ...file, dockets: fitted };
};

/** Each group's labels fitted, one label a page. */
const labelsPdfFile = async (
  title: string,
  groups: ReadonlyArray<LabelGroup>,
  options: PalletLabelOptions,
) => {
  const fitted: Array<LabelGroup> = [];
  for (const { sheet, labels } of groups) {
    fitted.push({ sheet, labels: await fitPalletLabels(sheet, labels, options) });
  }
  return fileOf((onLayout) => (
    <PalletLabelsPdf title={title} groups={fitted} onLayout={onLayout} {...options} />
  ));
};

/** `copies` of each of `pallets`, numbered among `all`. */
export const palletLabelsPdfFile = (
  sheet: JobSheet,
  run: {
    readonly pallets: ReadonlyArray<LabelPallet>;
    readonly all: ReadonlyArray<LabelPallet>;
    readonly copies: number;
  },
  options: PalletLabelOptions,
) =>
  labelsPdfFile(
    `Pallet labels for job ${sheet.woNo}`,
    [{ sheet, labels: labelRun(run.pallets, run.all, run.copies) }],
    options,
  );

export const receiptTagsPdfFile = (
  title: string,
  lines: ReadonlyArray<{
    readonly sheet: LabelSheet;
    readonly pallets: ReadonlyArray<LabelPallet>;
    readonly all: ReadonlyArray<LabelPallet>;
  }>,
  options: PalletLabelOptions,
) =>
  labelsPdfFile(
    title,
    lines.map(({ sheet, pallets, all }) => ({ sheet, labels: labelRun(pallets, all, 1) })),
    options,
  );

/** Load tags for pallets of any goods, each saying its own. */
export const loadTagsPdfFile = (
  tags: ReadonlyArray<LabelPrint & { readonly sheet: LabelSheet }>,
  options: PalletLabelOptions,
) =>
  labelsPdfFile(
    "Load tags",
    tags.map(({ sheet, ...tag }) => ({ sheet, labels: [tag] })),
    options,
  );

export const productionTagsPdfFile = async (
  sheet: JobSheet,
  flags: ReadonlyArray<ItemFlag>,
  quantities: ReadonlyArray<number | null>,
  seq: number | null,
) => {
  const fits = await fitProductionTags({ sheet, flags, count: quantities.length, seq }, quantities);
  return fileOf((onLayout) => (
    <ProductionTagsPdf
      sheet={sheet}
      flags={flags}
      quantities={quantities}
      seq={seq}
      fits={fits}
      onLayout={onLayout}
    />
  ));
};
