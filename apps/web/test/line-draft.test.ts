import type { OrderItem, OrderLinePreview } from "@rl-one/domain";
import { expect, it } from "vitest";
import { callOffProblem, emptyCallOff } from "../src/components/orders/call-off-rows.tsx";
import {
  lineInput,
  newLine,
  parsePrice,
  parseQuantity,
} from "../src/components/orders/entry/line-draft.ts";

it("takes whole quantities only", () => {
  expect(parseQuantity("1,000")).toBe(1000);
  expect(parseQuantity("700.5")).toBeNull();
});

it("rounds a price to the 3 decimals it is kept at", () => {
  expect(parsePrice("0.123456")).toBe(0.123);
  expect(parsePrice("0")).toBe(0);
  expect(parsePrice("")).toBeNull();
});

it("refuses a call-off of part of a box", () => {
  const row = { ...emptyCallOff(0), dueOn: "2033-04-01", quantity: "100.5" };
  expect(callOffProblem([row], 1000)).toBe("Call-off 1: enter a whole quantity, like 2500");
  expect(callOffProblem([{ ...row, quantity: "1,000" }], 1000)).toBeNull();
});

it("sends a line's instructions, V on flats only for one made here", () => {
  const item = { specNo: "ZZ1", versionNo: 1, description: "ZZ box" } as OrderItem;
  const line = {
    ...newLine(1, item),
    quantity: "100",
    dueOn: "2033-04-01",
    exactQty: true,
    disposablePallets: true,
    vOnFlats: true,
  };
  const preview = { price: 1, options: [], belowMinimum: null } as unknown as OrderLinePreview;
  expect(lineInput(line, preview)).toMatchObject({
    exactQty: true,
    disposablePallets: true,
    vOnFlats: true,
  });
  expect(lineInput({ ...line, orderType: "sales_only" }, preview)).not.toHaveProperty("vOnFlats");
  expect(lineInput({ ...newLine(1, item), quantity: "100" }, preview)).not.toHaveProperty(
    "exactQty",
  );
});
