import type { OrderItem, OrderLinePreview } from "@rl-one/domain";
import { expect, it } from "vitest";
import { callOffProblem, emptyCallOff } from "../src/components/orders/call-off-rows.tsx";
import {
  lineInput,
  newLine,
  parsePrice,
  priceNote,
} from "../src/components/orders/entry/line-draft.ts";
import { sharedDueDate } from "../src/components/orders/entry/shared-due-date.ts";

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

it("says beside the price when it is another quantity's, or there is none", () => {
  const line = newLine(1, { specNo: "ZZ1", versionNo: 1 } as OrderItem);
  const note = (quantity: number, proposed: object | null) =>
    priceNote(line, {
      price: proposed && 2,
      proposed,
      quantity,
      orderQuantity: quantity,
    } as unknown as OrderLinePreview);
  const of500 = { source: "break", fromQuantity: 500, deliverTo: null };
  expect(note(132, of500)).toEqual({
    text: "Below the first break of 500: check the price",
    check: true,
  });
  expect(note(500, of500)).toBeNull();
  expect(note(750, of500)?.check).toBe(false);
  expect(note(750, { ...of500, source: "band" })).toBeNull();
  expect(note(132, { ...of500, source: "band" })?.text).toContain("price list starts");
  expect(note(132, null)?.text).toBe("This item has no price on file: type one");
});

it("proposes the due date the order's open lines share, unless it has passed", () => {
  const line = (dueOn: string, status = "open") => ({ dueOn, status }) as never;
  const lines = [line("2033-04-01"), line("2033-04-01"), line("2033-05-01", "cancelled")];
  expect(sharedDueDate(lines, "2033-04-01")).toBe("2033-04-01");
  expect(sharedDueDate(lines, "2033-04-02")).toBeNull();
  expect(sharedDueDate([...lines, line("2033-04-08")], "2033-03-01")).toBeNull();
});
