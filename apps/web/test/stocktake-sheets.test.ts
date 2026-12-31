import type { StocktakeLine } from "@rl-one/domain";
import { expect, it } from "vitest";
import { sheetValues } from "@/components/stock/stocktake-sheets";

/** A line of sheet 1, as far as its value goes. */
const line = (bookQty: number, countedQty: number | null, unitCost: number) =>
  ({ sheetNo: 1, bookQty, countedQty, unitCost, varianceValue: null }) as StocktakeLine;

it("adds a sheet up at the whole cost, as the stocktake's own total does", () => {
  // An average over pallets, kept to 8 decimals: to 4 the sheet came to 24,900.00.
  const values = sheetValues([line(100_000, 100_000, 0.24900249), line(5, null, 1.005)]).get(1);
  expect(values?.book).toBe(24_905.27);
  expect(values?.counted).toBe(24_900.25);
  // Half a cent goes up, as Postgres rounds.
  expect(sheetValues([line(5, 1, 1.005)]).get(1)).toMatchObject({ book: 5.03, counted: 1.01 });
});
