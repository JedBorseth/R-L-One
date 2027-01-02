import { expect, it } from "vitest";
import { fewRows } from "./few-rows";

const rows = (...sizes: ReadonlyArray<Record<string, number>>) =>
  sizes.map((row) => new Map(Object.entries(row)));

it("picks the two rows with the most of each size, once each, in the table's order", () => {
  expect(
    fewRows(
      rows(
        { customer: 80, qty: 30 },
        { customer: 90, qty: 60 },
        { customer: 200, qty: 20 },
        { customer: 190, qty: 60, "qty facts": 55 },
        { customer: 120, qty: 10 },
      ),
    ),
  ).toEqual([1, 2, 3]);
});

it("picks no row for a size that is nothing in all of them", () => {
  expect(fewRows(rows({ notes: 0 }, { notes: 0, qty: 10 }))).toEqual([1]);
  expect(fewRows([])).toEqual([]);
});
