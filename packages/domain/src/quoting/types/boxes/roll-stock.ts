import { isRecord, num, numOr, round3 } from "../../common.ts";

/** The roll stock a quote's pads are cut from (docs/quoting.md, "Pads from a roll"). */
export interface PadRollStock {
  /** The item's board is the roll grade it matches. */
  readonly material: string;
  /** Per ton of 2,000 lb, CAD. */
  readonly costPerTon: number;
  readonly weightPerMSF: number;
  /**
   * "sheeted": the sheeter cuts the pads to size. "die": it cuts sheets, and a die cuts the pads.
   */
  readonly cut: "sheeted" | "die";
  /** Inches; null = the one that wastes least of those Setup lists. */
  readonly rollW: number | null;
  /** On the die; null = the most that fit. */
  readonly numberOut: number | null;
  /** Round the die, inches, both sides together; null = the boxes rates'. */
  readonly trim: number | null;
}

/** Undefined on a pad cut from board. */
export const readRollStock = (raw: unknown): PadRollStock | undefined => {
  if (!isRecord(raw)) return undefined;
  const above0 = (v: unknown) => (numOr(v, 0) > 0 ? numOr(v, 0) : null);
  const out = above0(raw.numberOut);
  return {
    material: typeof raw.material === "string" ? raw.material : "",
    costPerTon: Math.max(0, numOr(raw.costPerTon, 0)),
    weightPerMSF: Math.max(0, numOr(raw.weightPerMSF, 0)),
    cut: raw.cut === "die" ? "die" : "sheeted",
    rollW: above0(raw.rollW),
    numberOut: out === null ? null : Math.min(500, Math.max(1, Math.round(out))),
    trim:
      raw.trim === null || raw.trim === undefined || raw.trim === ""
        ? null
        : Math.max(0, numOr(raw.trim, 0)),
  };
};

/** Of chipboard: the sheeter's density (SHEETER COSTING B35). */
const LB_PER_MSF_PER_POINT = 2.75;

/** Inches: the points its name gives ("40pt chip" is 0.040"), else worked out from its weight. */
export const rollThicknessIn = (stock: PadRollStock): number => {
  const points = /(\d+(?:\.\d+)?)\s*-?\s*(?:pt|point)/i.exec(stock.material);
  return (points ? Number(points[1]) : num(stock.weightPerMSF) / LB_PER_MSF_PER_POINT) / 1000;
};

export interface PadRollLayout {
  readonly rollW: number;
  /** Side by side across the roll, and one after another along a cut. */
  readonly across: number;
  readonly along: number;
  readonly out: number;
  /** The pad's length runs across the roll. */
  readonly turned: boolean;
  /** Off the roll, inches. */
  readonly cutL: number;
  /** The pads edge to edge, inches: the die's size when die cut. */
  readonly finishedW: number;
  readonly finishedL: number;
  /** Roll width left over, inches. */
  readonly trimW: number;
  /** Of the roll that is not pads. */
  readonly wastePct: number;
}

/** What the pads are cut within, inches. */
export interface PadRollRoom {
  readonly widths: ReadonlyArray<number>;
  /** The longest cut. */
  readonly maxL: number;
  readonly dieCut: boolean;
  readonly numberOut: number | null;
  /** Round a die, both sides together, and the gap between its pads. */
  readonly trim: number;
  readonly gutter: number;
}

const padsAlong = (trim: number, gap: number) => (span: number, p: number) =>
  Math.max(0, Math.floor((span - trim + gap) / (p + gap) + 1e-9));

/** What a die can cut from one sheet of any of the widths; 0 when none fits. */
export const mostPadsOnRoll = (
  pad: { readonly w: number; readonly l: number },
  on: PadRollRoom,
): number => {
  if (!(pad.w > 0 && pad.l > 0)) return 0;
  const fit = padsAlong(Math.max(0, on.trim), Math.max(0, on.gutter));
  return Math.max(
    0,
    ...on.widths.flatMap((rollW) => [
      fit(rollW, pad.w) * fit(on.maxL, pad.l),
      fit(rollW, pad.l) * fit(on.maxL, pad.w),
    ]),
  );
};

/**
 * The layout that takes least roll a pad; on a tie the one with most pads a cut, then the narrower
 * roll, then the pad not turned. Null when the pads (or that many of them) fit no width.
 */
export const padRollLayout = (
  pad: { readonly w: number; readonly l: number },
  on: PadRollRoom,
): PadRollLayout | null => {
  if (!(pad.w > 0 && pad.l > 0)) return null;
  const trim = on.dieCut ? Math.max(0, on.trim) : 0;
  const gap = on.dieCut ? Math.max(0, on.gutter) : 0;
  const fit = padsAlong(trim, gap);
  const span = (n: number, p: number) => round3(n * p + (n - 1) * gap);
  const area = (x: PadRollLayout) => (x.rollW * x.cutL) / x.out;
  const better = (a: PadRollLayout, b: PadRollLayout) => {
    if (Math.abs(area(a) - area(b)) > 1e-6) return area(a) < area(b);
    if (a.out !== b.out) return a.out > b.out;
    if (a.rollW !== b.rollW) return a.rollW < b.rollW;
    return !a.turned && b.turned;
  };
  let best: PadRollLayout | null = null;
  for (const rollW of on.widths) {
    for (const turned of [false, true]) {
      const [pw, pl] = turned ? [pad.l, pad.w] : [pad.w, pad.l];
      const most = fit(rollW, pw);
      const longest = fit(on.maxL, pl);
      if (most < 1 || longest < 1) continue;
      const grids: Array<readonly [number, number]> = [];
      if (!on.dieCut) grids.push([most, 1]);
      else if (on.numberOut === null) grids.push([most, longest]);
      else {
        for (let across = 1; across <= Math.min(most, on.numberOut); across++) {
          const along = on.numberOut / across;
          if (Number.isInteger(along) && along <= longest) grids.push([across, along]);
        }
      }
      for (const [across, along] of grids) {
        const finishedW = span(across, pw);
        const finishedL = span(along, pl);
        const cutL = round3(finishedL + trim);
        const out = across * along;
        const lay: PadRollLayout = {
          rollW,
          across,
          along,
          out,
          turned,
          cutL,
          finishedW,
          finishedL,
          trimW: round3(rollW - finishedW),
          wastePct: Math.max(0, (1 - (out * pad.w * pad.l) / (rollW * cutL)) * 100),
        };
        if (best === null || better(lay, best)) best = lay;
      }
    }
  }
  return best;
};
