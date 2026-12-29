import { expect, it } from "vitest";
import { callOffProblem, emptyCallOff } from "../src/components/orders/call-off-rows.tsx";
import { parsePrice, parseQuantity } from "../src/components/orders/entry/line-draft.ts";

it("takes whole quantities only", () => {
  expect(parseQuantity("1,000")).toBe(1000);
  expect(parseQuantity("700.5")).toBeNull();
});

it("rounds a price to the four decimals it is kept at", () => {
  expect(parsePrice("0.123456")).toBe(0.1235);
  expect(parsePrice("0")).toBe(0);
  expect(parsePrice("")).toBeNull();
});

it("refuses a call-off of part of a box", () => {
  const row = { ...emptyCallOff(0), dueOn: "2033-04-01", quantity: "100.5" };
  expect(callOffProblem([row], 1000)).toBe("Call-off 1: enter a whole quantity, like 2500");
  expect(callOffProblem([{ ...row, quantity: "1,000" }], 1000)).toBeNull();
});
