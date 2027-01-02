import { num } from "../../common.ts";
import { fitsInRows, overLayout } from "../../over-layout.ts";
import type { OverLayout, QuotingContext } from "../../types.ts";
import { partitionRates } from "../partition/rates.ts";
import { boxGeometry } from "./calc.ts";
import { dieGoesOn } from "./die-sheet.ts";
import { blankInUse } from "./geometry.ts";
import type { BoxesInputs } from "./inputs.ts";
import { BOXES_RATES_KEY, type BoxesRates, boxesRates } from "./rates.ts";
import { rollPadLayout } from "./roll-pad.ts";

/** Pads off a roll: the number out typed on the die, against the most any roll width gives. */
const onRoll = (
  inputs: BoxesInputs,
  R: BoxesRates,
  ctx: QuotingContext,
): ReadonlyArray<OverLayout> => {
  const stock = inputs.rollStock;
  if (stock?.cut !== "die" || stock.numberOut === null) return [];
  if (!(num(inputs.W) > 0 && num(inputs.L) > 0)) return [];
  const widths = stock.rollW === null ? partitionRates(ctx).rollWidths : [stock.rollW];
  const most = widths.map(
    (rollW) =>
      rollPadLayout({ ...inputs, rollStock: { ...stock, rollW, numberOut: null } }, R, ctx)?.out ??
      0,
  );
  return overLayout("roll", "pads", stock.numberOut, Math.max(0, ...most));
};

/**
 * The numbers a sheet typed on a box, pad or die-cut quote above what the sheet holds of its
 * blank (`over-layout.ts`).
 */
export const boxOverLayout = (
  inputs: BoxesInputs,
  ctx: QuotingContext,
): ReadonlyArray<OverLayout> => {
  const R = boxesRates(ctx.savedRates(BOXES_RATES_KEY));
  if (inputs.rollStock) return onRoll(inputs, R, ctx);
  const blank = blankInUse(inputs, R);
  const { orderLine, smallLine, layout } = boxGeometry(inputs, R, ctx.settings, "");
  const what = inputs.style === "pad" ? "pads" : "blanks";
  const die = layout?.die;
  // A die that goes on its sheet cuts what it says: its pieces may nest.
  const nests = die !== undefined && dieGoesOn(die, orderLine.sheetW, orderLine.sheetL);
  return [
    ...(nests
      ? []
      : overLayout(
          die ? "die" : "sheet",
          what,
          orderLine.up,
          fitsInRows(blank, { w: orderLine.sheetW, l: orderLine.sheetL }),
        )),
    ...(smallLine
      ? overLayout(
          "small",
          what,
          smallLine.up,
          fitsInRows(blank, { w: smallLine.sheetW, l: smallLine.sheetL }),
        )
      : []),
  ];
};
