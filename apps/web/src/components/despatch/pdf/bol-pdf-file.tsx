import type { CompanySettings, DespatchDetail, DraftDespatch } from "@rl-one/domain";
import type { Fit } from "@/components/pdf/kit/fit";
import { renderPdf } from "@/components/pdf/kit/layout";
import { customsByDefault, hasCustomsPage } from "@/lib/customs";
import { printableBols } from "../bol-copy";
import { BolPdf } from "./bol-pdf";
import { type BolFit, fitBols, fitDraftBol } from "./bol-pdf-fit";
import { DraftBolPdf } from "./draft-bol-pdf";

/**
 * The PDFs the print pages show, download and print, made by the page rules in bol-pdf-fit.tsx.
 * The fonts must be registered first (components/pdf/kit/fonts.ts).
 */

/**
 * One or more BOLs as one PDF, each from a new page; a cancelled one shipped nothing and is
 * left out. A cross-border one is followed by its commercial invoice for customs, unless it is
 * blind; `customs` says otherwise for all of them. Null when there is nothing to print.
 */
export const bolPdfFile = async (
  despatches: ReadonlyArray<DespatchDetail>,
  company: CompanySettings | null,
  customs?: boolean,
): Promise<{
  readonly blob: Blob;
  readonly pageCount: number;
  readonly fits: ReadonlyArray<BolFit>;
} | null> => {
  const printable = printableBols(despatches);
  if (printable.length === 0) return null;
  const bols = (await fitBols(printable, company)).map((b) => ({
    ...b,
    customs:
      customs === undefined ? customsByDefault(b.despatch) : customs && hasCustomsPage(b.despatch),
  }));
  const { blob, pages } = await renderPdf((onLayout) => (
    <BolPdf bols={bols} company={company} onLayout={onLayout} />
  ));
  return { blob, pageCount: pages.length, fits: bols.map((b) => b.fit) };
};

/** A draft BOL on its one page. */
export const draftBolPdfFile = async (
  draft: DraftDespatch,
): Promise<{ readonly blob: Blob; readonly pageCount: number; readonly fit: Fit }> => {
  const fit = await fitDraftBol(draft);
  const { blob, pages } = await renderPdf((onLayout) => (
    <DraftBolPdf draft={draft} fit={fit} onLayout={onLayout} />
  ));
  return { blob, pageCount: pages.length, fit };
};
