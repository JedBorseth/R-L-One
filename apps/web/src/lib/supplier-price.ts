import type { BoardSpec } from "@rl-one/domain";

/** How many a unit's price is for; null for a unit that says nothing about one sheet. */
const PIECES: Readonly<Record<string, number>> = { EAC: 1, HUN: 100, THO: 1000 };

/** Whether a price in this unit is for sheets of a size, so the size is needed to compare it. */
export const pricedBySheet = (unitCode: string) => unitCode in PIECES || unitCode === "LOT";

/**
 * A supplier's price per MSF (1,000 sq ft), which is how a quote and the price books keep board:
 * as given, or worked out from a price for sheets of a size in inches. Null when it can't be.
 */
export const perMsf = (
  price: { readonly price: number; readonly unitCode: string; readonly quantity: number },
  sheet: { readonly width: number; readonly length: number } | null,
): number | null => {
  if (price.unitCode === "MSF") return price.price;
  if (price.unitCode === "FT2") return round(price.price * 1000);
  if (!pricedBySheet(price.unitCode) || sheet === null) return null;
  const area = (sheet.width * sheet.length) / 144;
  const each = price.price / (PIECES[price.unitCode] ?? price.quantity);
  return area > 0 && Number.isFinite(each) ? round((each / area) * 1000) : null;
};

const round = (v: number) => Math.round(v * 100) / 100;

const isBoard = (v: unknown): v is BoardSpec =>
  typeof v === "object" &&
  v !== null &&
  "wall" in v &&
  "grade" in v &&
  "liner" in v &&
  "upgrades" in v;

export interface BoardPlace {
  readonly path: ReadonlyArray<string | number>;
  readonly board: BoardSpec;
}

/** Every board a quote's inputs price, and where each is. */
export const boardPlaces = (
  inputs: unknown,
  path: ReadonlyArray<string | number> = [],
): ReadonlyArray<BoardPlace> => {
  if (isBoard(inputs)) return [{ path, board: inputs }];
  if (Array.isArray(inputs)) return inputs.flatMap((v, i) => boardPlaces(v, [...path, i]));
  if (typeof inputs !== "object" || inputs === null) return [];
  return Object.entries(inputs).flatMap(([key, v]) => boardPlaces(v, [...path, key]));
};

/** The inputs with the board at `path` replaced. */
export const withBoardAt = (
  inputs: unknown,
  path: ReadonlyArray<string | number>,
  board: BoardSpec,
): unknown => {
  const [key, ...rest] = path;
  if (key === undefined) return board;
  if (Array.isArray(inputs)) {
    return inputs.map((v, i) => (i === key ? withBoardAt(v, rest, board) : v));
  }
  const fields = inputs as Record<string, unknown>;
  return { ...fields, [key]: withBoardAt(fields[key], rest, board) };
};
