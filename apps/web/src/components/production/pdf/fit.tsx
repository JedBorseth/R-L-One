import { Page } from "@react-pdf/renderer";
import type { ItemFlag, JobSheet } from "@rl-one/domain";
import type { ReactElement } from "react";
import { isOnePage } from "@/components/pdf/kit/fit";
import { renderPdf } from "@/components/pdf/kit/layout";
import { PdfDocument } from "@/components/pdf/kit/page";
import type { LabelSheet } from "@/components/production/pallet-label-run";
import { nextPlace } from "@/components/production/production-tag-run";
import {
  DEFAULT_FIT,
  DOCKET_FILL,
  type DocketFit,
  type DocketInput,
  DocketProbe,
  docketPages,
  PROBE_PAGES,
} from "./job-sheet-pdf";
import { LABEL } from "./label-fold";
import {
  type LabelFit,
  type LabelPrint,
  type PalletLabelOptions,
  PalletLabelPdf,
  poLayout,
} from "./pallet-labels-pdf";
import {
  NEXT_MIN,
  nextWidest,
  ProductionTagPdf,
  type TagFit,
  widestOf,
} from "./production-tag-pdf";
import { DOCKET_CONTENT, DOCKET_MARGIN, LABEL_MARGIN, LABEL_PRINT_SCALE, LETTER } from "./theme";

/**
 * Fitting the production paperwork to its page: every docket page, label and tag is one page,
 * never running over. react-pdf can't say how tall something is without setting it, so each step
 * renders it and reads the laid-out page back.
 */

/** The drawings' height limit, CSS pixels: as measured, and grown into room to spare. */
const FIGURE_MIN = 170;
const FIGURE_MAX = 260;

const ROOM = DOCKET_CONTENT.height * DOCKET_FILL;

/** How tall a docket page sets, points, fitted so. */
const docketHeight = async (input: DocketInput, page: "outer" | "inner", fit: DocketFit) => {
  const { pages } = await renderPdf((onLayout) => (
    <DocketProbe input={input} page={page} fit={fit} onLayout={onLayout} />
  ));
  const room = LETTER.height * PROBE_PAGES - 2 * DOCKET_MARGIN.vertical;
  return (pages[0]?.fill ?? 0) * room;
};

/**
 * Fits one docket page to its letter page. It is measured with the drawings at most 170 px tall.
 * When that is over 97% of the page, the docket prints scaled down just enough: the width scales
 * with it, so the lines break the same and one measure gives the scale. When it is under, the
 * drawings may grow by half the room to spare, and the write-in boxes take the rest.
 */
const fitDocketPage = async (input: DocketInput, page: "outer" | "inner"): Promise<DocketFit> => {
  const natural = await docketHeight(input, page, DEFAULT_FIT);
  if (natural > ROOM) {
    // A little more if rounding left it a hair over.
    let zoom = Math.floor((ROOM / natural) * 1000) / 1000;
    for (let i = 0; i < 4; i++) {
      if ((await docketHeight(input, page, { zoom, figureMax: FIGURE_MIN })) <= ROOM) break;
      zoom = Math.floor((zoom - 0.005) * 1000) / 1000;
    }
    return { zoom, figureMax: FIGURE_MIN };
  }
  const sparePx = (ROOM - natural) / 0.75;
  let figureMax = Math.floor(Math.min(FIGURE_MIN + sparePx / 2, FIGURE_MAX));
  // A drawing grown taller can wrap its caption onto another line: step back until it fits.
  while (
    figureMax > FIGURE_MIN &&
    (await docketHeight(input, page, { zoom: 1, figureMax })) > ROOM
  ) {
    figureMax = Math.max(FIGURE_MIN, figureMax - 10);
  }
  return { zoom: 1, figureMax };
};

export const fitDockets = async (
  dockets: ReadonlyArray<DocketInput>,
): Promise<ReadonlyArray<DocketInput>> => {
  const out: Array<DocketInput> = [];
  for (const d of dockets) {
    const fit: { outer?: DocketFit; inner?: DocketFit } = {};
    for (const page of docketPages(d)) fit[page] = await fitDocketPage(d, page);
    out.push({ ...d, fit });
  }
  return out;
};

/** Whether a label fits its 4 × 6: words that run over a page of its height make a second. */
const labelFits = async (label: ReactElement) => {
  const { pages } = await renderPdf((onLayout) => (
    <PdfDocument title="Label" onLayout={onLayout}>
      <Page
        // A point over, for rounding: a label exactly its height must not count as running over.
        size={[LETTER.width, LABEL.height * 0.75 * LABEL_PRINT_SCALE + 2 * LABEL_MARGIN + 1]}
        style={{ padding: LABEL_MARGIN, alignItems: "center" }}
      >
        {label}
      </Page>
    </PdfDocument>
  ));
  return isOnePage(pages);
};

/** Those of one `kind` set alike and share one fit: a run of 99 labels fits a handful. */
const fitEach = async <A, Fit>(
  all: ReadonlyArray<A>,
  kind: (a: A, i: number) => ReadonlyArray<unknown>,
  fitOne: (a: A, i: number) => Promise<Fit>,
): Promise<ReadonlyArray<Fit>> => {
  const fits = new Map<string, Fit>();
  const out: Array<Fit> = [];
  for (const [i, a] of all.entries()) {
    const key = JSON.stringify(kind(a, i));
    const fit = fits.get(key) ?? (await fitOne(a, i));
    fits.set(key, fit);
    out.push(fit);
  }
  return out;
};

const ZOOM_MIN = 0.3;
/** The smaller writing comes down to this before the PO gets any smaller, and the PO's least. */
const SMALL_MIN = 0.5;
const PO_MIN = 24;

const largestZoom = async (fits: (zoom: number) => Promise<boolean>, floor = ZOOM_MIN) => {
  if (await fits(1)) return 1;
  let lo = floor;
  let hi = 1;
  for (let i = 0; i < 7; i++) {
    const mid = (lo + hi) / 2;
    if (await fits(mid)) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo * 1000) / 1000;
};

/**
 * The quantity stays 60 px and the PO as big as it while the smaller writing is scaled down; only
 * then does the PO come down, and last of all the smaller writing goes further.
 */
const fitPalletLabel = async (
  sheet: LabelSheet,
  label: LabelPrint,
  options: PalletLabelOptions,
): Promise<LabelFit> => {
  const fits = (fit: LabelFit) =>
    labelFits(<PalletLabelPdf sheet={sheet} label={{ ...label, fit }} probe {...options} />);
  const start = poLayout(sheet.customerPo || "—").size;
  for (let po = start; po >= PO_MIN; po -= 2) {
    if (await fits({ po, zoom: SMALL_MIN })) {
      return { po, zoom: await largestZoom((z) => fits({ po, zoom: z }), SMALL_MIN) };
    }
  }
  const zoom = await largestZoom((z) => fits({ po: PO_MIN, zoom: z }));
  return { po: PO_MIN, zoom };
};

export const fitPalletLabels = async (
  sheet: LabelSheet,
  labels: ReadonlyArray<LabelPrint>,
  options: PalletLabelOptions,
): Promise<ReadonlyArray<LabelPrint>> => {
  const fits = await fitEach(
    labels,
    // Everything that can change a label's height: not its pallet's number, or which copy it is.
    ({ pallet, index, count }) => [
      pallet.quantity,
      pallet.partNo,
      pallet.barcode ?? null,
      pallet.createdAt?.getTime() ?? null,
      String(index).length,
      String(count).length,
    ],
    (label) => fitPalletLabel(sheet, label, options),
  );
  return labels.map((label, i) => ({ ...label, fit: fits[i] }));
};

/**
 * The next machine as big as the room below the fold allows, and only when even `NEXT_MIN` does
 * not fit is the smaller writing scaled down. One size for the run's next machine: a stack of
 * tags reads the same from tag to tag.
 */
export const fitProductionTags = async (
  props: {
    readonly sheet: JobSheet;
    readonly flags: ReadonlyArray<ItemFlag>;
    readonly count: number;
    readonly seq: number | null;
  },
  quantities: ReadonlyArray<number | null>,
): Promise<ReadonlyArray<TagFit>> => {
  const widest = nextWidest(nextPlace(props.sheet, props.seq).code);
  const widestQuantity = widestOf(quantities);
  const low = Math.min(NEXT_MIN, widest);
  const fits = await fitEach(
    quantities,
    (quantity, i) => [quantity === null, String(i + 1).length],
    async (quantity, i): Promise<Required<TagFit>> => {
      const tagFits = (fit: TagFit) =>
        labelFits(
          <ProductionTagPdf
            {...props}
            index={i + 1}
            quantity={quantity}
            widest={widestQuantity}
            fit={fit}
            probe
          />,
        );
      if (!(await tagFits({ next: low, zoom: 1 }))) {
        return { next: low, zoom: await largestZoom((zoom) => tagFits({ next: low, zoom })) };
      }
      // The largest size that fits: it fits at `lo`, not past `hi`.
      let lo = low;
      let hi = widest + 1;
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (await tagFits({ next: mid, zoom: 1 })) lo = mid;
        else hi = mid;
      }
      return { next: lo, zoom: 1 };
    },
  );
  const next = Math.min(...fits.map((f) => f.next));
  return fits.map((f) => ({ ...f, next }));
};
