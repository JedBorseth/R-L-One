import { isWholeEnough, type StockPartKind, type ValidationFailed } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { invalid } from "./refusals.ts";

/** What a kind of stock is counted in, when that is always whole: rolls and ink are weighed. */
const COUNTED: Partial<Record<StockPartKind, string>> = { board: "Sheets", finished: "Boxes" };

/** Why `quantity` of a part can't be stocked as typed, or null when it can. */
export const partPieceText = (
  part: { readonly kind: StockPartKind; readonly partNo: string },
  quantity: number,
  left = 0,
): string | null => {
  const counted = COUNTED[part.kind];
  return counted === undefined || isWholeEnough(quantity, left)
    ? null
    : `${part.partNo}: ${quantity} is not a whole number. ${counted} are counted whole.`;
};

/**
 * Refuses part of a sheet or of a box. `left` is what the quantity comes out of or goes on to:
 * where that already has a fraction, as some old records do, one may be typed to put it right.
 */
export const requireWhole = (
  part: { readonly kind: StockPartKind; readonly partNo: string },
  quantity: number,
  left = 0,
): Effect.Effect<void, ValidationFailed> => {
  const message = partPieceText(part, quantity, left);
  return message === null ? Effect.void : Effect.fail(invalid(message));
};
