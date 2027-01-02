import { num } from "../../common.ts";
import { fitsInRows, overDie, overLayout } from "../../over-layout.ts";
import type { OverLayout, QuotingContext } from "../../types.ts";
import { boxGeometry } from "./calc.ts";
import { dieGoesOn } from "./die-sheet.ts";
import { blankInUse } from "./geometry.ts";
import type { BoxesInputs } from "./inputs.ts";
import { BOXES_RATES_KEY, type BoxesRates, boxesRates } from "./rates.ts";
import { mostRollPads } from "./roll-pad.ts";

/** Pads off a roll: the number out typed on the die, against the most any roll width gives. */
const onRoll = (
  inputs: BoxesInputs,
  R: BoxesRates,
  ctx: QuotingContext,
): ReadonlyArray<OverLayout> => {
  const stock = inputs.rollStock;
  if (stock?.cut !== "die" || stock.numberOut === null) return [];
  if (!(num(inputs.W) > 0 && num(inputs.L) > 0)) return [];
  return overLayout("roll", "pads", stock.numberOut, mostRollPads(inputs, stock, R, ctx));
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
  const sheet = { w: orderLine.sheetW, l: orderLine.sheetL };
  return [
    ...(die && dieGoesOn(die, sheet.w, sheet.l)
      ? overDie("die", what, orderLine.up, blank, sheet)
      : overLayout(die ? "die" : "sheet", what, orderLine.up, fitsInRows(blank, sheet))),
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
