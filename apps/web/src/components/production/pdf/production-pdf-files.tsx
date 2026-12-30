import type { ItemFlag, JobSheet } from "@rl-one/domain";
import { renderPdf } from "@/components/pdf/kit/layout";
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
 * The production paperwork as PDF files: each document fitted to its page by the floor's rule
 * (fit.ts), then set. The fonts must be registered first (render-production-pdf.ts in the
 * browser, scripts/pdf/render-production.tsx in Node).
 */

export interface PdfFile {
  readonly blob: Blob;
  readonly pageCount: number;
}

/** Job sheets, each docket on its own page (a laminated docket on two). */
export const jobSheetsPdfFile = async (
  dockets: ReadonlyArray<DocketInput>,
  title?: string,
): Promise<PdfFile & { readonly dockets: ReadonlyArray<DocketInput> }> => {
  const fitted = await fitDockets(dockets);
  const { blob, pages } = await renderPdf((onLayout) => (
    <JobSheetsPdf dockets={fitted} title={title} onLayout={onLayout} />
  ));
  return { blob, pageCount: pages.length, dockets: fitted };
};

/** Pallet labels: `copies` of each of `pallets`, numbered among `all`, one label a page. */
export const palletLabelsPdfFile = async (
  sheet: JobSheet,
  run: {
    readonly pallets: ReadonlyArray<LabelPallet>;
    readonly all: ReadonlyArray<LabelPallet>;
    readonly copies: number;
  },
  options: PalletLabelOptions,
): Promise<PdfFile> => {
  const labels = await fitPalletLabels(sheet, labelRun(run.pallets, run.all, run.copies), options);
  const { blob, pages } = await renderPdf((onLayout) => (
    <PalletLabelsPdf
      title={`Pallet labels for job ${sheet.woNo}`}
      groups={[{ sheet, labels }]}
      onLayout={onLayout}
      {...options}
    />
  ));
  return { blob, pageCount: pages.length };
};

/** Load tags for goods received: each line's pallets numbered among its own, one tag a page. */
export const receiptTagsPdfFile = async (
  title: string,
  lines: ReadonlyArray<{
    readonly sheet: LabelSheet;
    readonly pallets: ReadonlyArray<LabelPallet>;
    readonly all: ReadonlyArray<LabelPallet>;
  }>,
  options: PalletLabelOptions,
): Promise<PdfFile> => {
  const groups: Array<LabelGroup> = [];
  for (const { sheet, pallets, all } of lines) {
    groups.push({
      sheet,
      labels: await fitPalletLabels(sheet, labelRun(pallets, all, 1), options),
    });
  }
  const { blob, pages } = await renderPdf((onLayout) => (
    <PalletLabelsPdf title={title} groups={groups} onLayout={onLayout} {...options} />
  ));
  return { blob, pageCount: pages.length };
};

/** Load tags for pallets of any goods, each saying its own; numbered as given, one a page. */
export const loadTagsPdfFile = async (
  tags: ReadonlyArray<LabelPrint & { readonly sheet: LabelSheet }>,
  options: PalletLabelOptions,
): Promise<PdfFile> => {
  const groups: Array<LabelGroup> = [];
  for (const { sheet, ...tag } of tags) {
    groups.push({ sheet, labels: await fitPalletLabels(sheet, [tag], options) });
  }
  const { blob, pages } = await renderPdf((onLayout) => (
    <PalletLabelsPdf title="Load tags" groups={groups} onLayout={onLayout} {...options} />
  ));
  return { blob, pageCount: pages.length };
};

/** Production tags, one a page; each quantity null to write it in. */
export const productionTagsPdfFile = async (
  sheet: JobSheet,
  flags: ReadonlyArray<ItemFlag>,
  quantities: ReadonlyArray<number | null>,
  seq: number | null,
): Promise<PdfFile> => {
  const fits = await fitProductionTags({ sheet, flags, count: quantities.length, seq }, quantities);
  const { blob, pages } = await renderPdf((onLayout) => (
    <ProductionTagsPdf
      sheet={sheet}
      flags={flags}
      quantities={quantities}
      seq={seq}
      fits={fits}
      onLayout={onLayout}
    />
  ));
  return { blob, pageCount: pages.length };
};
