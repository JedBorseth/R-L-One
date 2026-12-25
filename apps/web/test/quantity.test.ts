import { expect, it } from "vitest";
import { parseQuantityList, parseWholeQuantity } from "../src/lib/quantity.ts";

it.each([
  ["2500", 2500],
  ["2,500", 2500],
  [" 1,250,000 ", 1_250_000],
  ["2.5k", 2500],
  ["2.3K", 2300],
  ["5k", 5000],
  ["700.5", null],
  ["1.2345k", null],
  ["1,50", null],
  ["2500,000", null],
  ["0", null],
  ["-5", null],
  ["500 boxes", null],
  ["", null],
])("reads the quantity %j as %j", (text, value) => {
  expect(parseWholeQuantity(text)).toBe(value);
});

it.each([
  ["2,500", [2500]],
  ["500, 1000", [500, 1000]],
  ["500, 750", [500, 750]],
  ["500,1000,2500", [500, 1000, 2500]],
  ["1000,250", [1000, 250]],
  ["2,500, 5,000", [2500, 5000]],
  ["2,500 and 5,000", [2500, 5000]],
  ["5k, 10k", [5000, 10_000]],
  ["5k/10k", [5000, 10_000]],
  ["500 1000", [500, 1000]],
  ["500, lots", null],
  ["", null],
])("reads the quantities %j as %j", (text, values) => {
  expect(parseQuantityList(text)).toEqual(values);
});
