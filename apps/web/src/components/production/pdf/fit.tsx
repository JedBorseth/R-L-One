import { Page } from "@react-pdf/renderer";
import type { ItemFlag, JobSheet } from "@rl-one/domain";
import type { ReactElement } from "react";
import { isOnePage } from "@/components/pdf/kit/fit";
import type { OnLayout } from "@/components/pdf/kit/layout";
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
 * Fitting the production paperwork to its page, the floor's rule: every docket, label and tag
 * is one page (a laminated docket two: the outer and its inner sleeve), never running over.
 * react-pdf can't say how tall something is without setting it, so each step renders it and
 * reads the laid-out page back (the kit's `renderPdf`).
 */

// ---------------------------------------------------------------------------------------
// Dockets

/**
 * The drawings' height limit, CSS pixels: 170 when the docket is measured, and up to 260 when
 * the page has room to spare (`FIGURE_MAX_HEIGHT`).
 */
const FIGURE_MIN = 170;
const FIGURE_MAX = 260;

/** The height the docket may take, points: 97% of the page inside its margins. */
const ROOM = DOCKET_CONTENT.height * DOCKET_FILL;

/** How tall a docket page sets, points, as fitted so: one render on a page too tall to run over. */
const docketHeight = async (input: DocketInput, page: "outer" | "inner", fit: DocketFit) => {
  const { pages } = await renderPdf((onLayout: OnLayout) => (
    <DocketProbe input={input} page={page} fit={fit} onLayout={onLayout} />
  ));
  const room = LETTER.height * PROBE_PAGES - 2 * DOCKET_MARGIN.vertical;
  return (pages[0]?.fill ?? 0) * room;
};

/**
 * Fits one docket page to its letter page, as the browser's `PrintSheet onePage` did:
 *
 * - it measures the docket with the drawings at most 170 px tall;
 * - when that is taller than the page (97% of it), it prints the docket scaled down just
 *   enough to fit. Everything scales together, the width with it, so the lines break the same
 *   and the height scales by the same factor: one measure gives the scale;
 * - when it is shorter, the drawings may grow by half the room to spare, up to 260 px, and the
 *   write-in boxes take the rest.
 */
export const fitDocketPage = async (
  input: DocketInput,
  page: "outer" | "inner",
): Promise<DocketFit> => {
  const natural = await docketHeight(input, page, DEFAULT_FIT);
  if (natural > ROOM) {
    // Too tall: scale down to fit, then a little more if rounding left it a hair over.
    let zoom = Math.floor((ROOM / natural) * 1000) / 1000;
    for (let i = 0; i < 4; i++) {
      if ((await docketHeight(input, page, { zoom, figureMax: FIGURE_MIN })) <= ROOM) break;
      zoom = Math.floor((zoom - 0.005) * 1000) / 1000;
    }
    return { zoom, figureMax: FIGURE_MIN };
  }
  // Room to spare: half of it to the drawings, in CSS pixels.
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

/** Every docket with each of its pages fitted. */
export const fitDockets = async (
  dockets: ReadonlyArray<DocketInput>,
): Promise<ReadonlyArray<DocketInput>> => {
  const out: Array<DocketInput> = [];
  for (const d of dockets) {
    const pages = docketPages(d);
    const outer = await fitDocketPage(d, "outer");
    const inner = pages.includes("inner") ? await fitDocketPage(d, "inner") : undefined;
    out.push({ ...d, fit: inner ? { outer, inner } : { outer } });
  }
  return out;
};

// ---------------------------------------------------------------------------------------
// Pallet labels and production tags: one 4 × 6 label a page, never running over

/**
 * Whether a label fits its 4 × 6: drawn as tall as its words on a page exactly the label's
 * height (and its margins), words that run over make a second page.
 */
const labelFits = async (label: ReactElement) => {
  const { pages } = await renderPdf((onLayout: OnLayout) => (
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

/** The most a label or tag is scaled down to. */
const ZOOM_MIN = 0.3;
/**
 * A pallet label's smaller writing is scaled down to this before its PO gets any smaller, and
 * the smallest the PO is then set (CSS px).
 */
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
 * A label that runs over its 4 × 6. The quantity stays 60 px and the PO as big as it (on up to
 * four lines) while the smaller writing is scaled down, to half its size; only then does the
 * PO come down, 2 px at a time, and last of all the smaller writing goes further.
 */
export const fitPalletLabel = async (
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

/**
 * Every label fitted. Labels that differ only in what never changes their height (the
 * pallet's number, its copy) share one fit, so a run of 99 labels ahead of production fits a
 * handful.
 */
export const fitPalletLabels = async (
  sheet: LabelSheet,
  labels: ReadonlyArray<LabelPrint>,
  options: PalletLabelOptions,
): Promise<ReadonlyArray<LabelPrint>> => {
  const fits = new Map<string, LabelFit>();
  const out: Array<LabelPrint> = [];
  for (const label of labels) {
    const key = JSON.stringify([
      label.pallet.quantity,
      label.pallet.partNo,
      label.pallet.barcode ?? null,
      label.pallet.createdAt?.getTime() ?? null,
      String(label.index).length,
      String(label.count).length,
    ]);
    let fit = fits.get(key);
    if (fit === undefined) {
      fit = await fitPalletLabel(sheet, label, options);
      fits.set(key, fit);
    }
    out.push({ ...label, fit });
  }
  return out;
};

/**
 * Each production tag's fit: the next machine as big as the room below the fold allows (from
 * as wide as it goes down to 40 px), and only when even 40 px does not fit is the smaller
 * writing scaled down. The barcode, quantity and job number are sized by their width alone.
 * One size for the run's next machine: a stack of tags reads the same from tag to tag.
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
  // Tags that differ only in their number and quantity's digits set alike: fit each kind once.
  const fits = new Map<string, TagFit>();
  const out: Array<TagFit> = [];
  for (const [i, quantity] of quantities.entries()) {
    const key = JSON.stringify([quantity === null, String(i + 1).length]);
    const known = fits.get(key);
    if (known) {
      out.push(known);
      continue;
    }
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
    const low = Math.min(NEXT_MIN, widest);
    let fit: TagFit;
    if (!(await tagFits({ next: low, zoom: 1 }))) {
      fit = { next: low, zoom: await largestZoom((zoom) => tagFits({ next: low, zoom })) };
    } else {
      // The largest size that fits: it fits at `lo`, not past `hi`.
      let lo = low;
      let hi = widest + 1;
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        if (await tagFits({ next: mid, zoom: 1 })) lo = mid;
        else hi = mid;
      }
      fit = { next: lo, zoom: 1 };
    }
    fits.set(key, fit);
    out.push(fit);
  }
  const next = Math.min(...out.map((f) => f.next ?? widest));
  return out.map((f) => ({ ...f, next }));
};
