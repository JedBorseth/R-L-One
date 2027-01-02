import type { CompanySettings, DespatchDetail, DraftDespatch } from "@rl-one/domain";
import { type Fit, fitAlwaysOnePage, fitDocuments, shrinkFloor } from "@/components/pdf/kit/fit";
import { fitTable } from "@/components/pdf/kit/fit-table";
import { type PageLayout, renderPdf } from "@/components/pdf/kit/layout";
import { REM } from "@/components/pdf/kit/theme";
import { customsByDefault, hasCustomsPage } from "@/lib/customs";
import { printableBols } from "../bol-copy";
import { BolPdf, type BolSetting } from "./bol-pdf";
import { DraftBolPdf } from "./draft-bol-pdf";

/** The smallest a BOL is shrunk to stay on one page: its 12px (9pt) body text at 6.5pt. */
const MIN_BOL_SCALE = shrinkFloor(REM);
/** The smallest a draft is shrunk to stay on its one page. */
const MIN_DRAFT_SCALE = 0.3;

/** How full the emptiest page but the last is. */
const emptiest = ({ pages }: { readonly pages: ReadonlyArray<PageLayout> }) =>
  Math.min(...pages.slice(0, -1).map((p) => Math.round(p.fill * 100)));

/**
 * One or more BOLs as one PDF, each from a new page, each set by the page rule for customer
 * documents (components/pdf/kit/fit-table.ts); a cancelled one shipped nothing and is left out. A
 * cross-border one is followed by its commercial invoice for customs, unless it is blind;
 * `customs` says otherwise for all of them. The fonts must be registered first. Null when there is
 * nothing to print.
 */
export const bolPdfFile = (
  despatches: ReadonlyArray<DespatchDetail>,
  company: CompanySettings | null,
  customs?: boolean,
) =>
  fitDocuments<DespatchDetail, BolSetting>(
    printableBols(despatches),
    (pages, onLayout) => <BolPdf pages={pages} company={company} onLayout={onLayout} />,
    async (trial, despatch) => ({
      ...(await fitTable(trial, {
        floor: MIN_BOL_SCALE,
        short: despatch.lines.length <= 10,
        carries: [3, 2, 1],
        // None fills its pages well: the one whose emptiest page is fullest.
        otherwise: (tried) =>
          tried.reduce((best, t) => (emptiest(t) > emptiest(best) ? t : best)).fit,
      })),
      customs:
        customs === undefined ? customsByDefault(despatch) : customs && hasCustomsPage(despatch),
    }),
  );

/** A draft BOL: shop-floor paperwork, so always one page. */
export const draftBolPdfFile = async (draft: DraftDespatch) => {
  const render = (fit: Fit) =>
    renderPdf((onLayout) => <DraftBolPdf draft={draft} fit={fit} onLayout={onLayout} />);
  const fit = await fitAlwaysOnePage(async (at) => (await render(at)).pages, MIN_DRAFT_SCALE);
  return { ...(await render(fit)), fit };
};
