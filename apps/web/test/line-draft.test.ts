import type { OrderItem, OrderLinePreview } from "@rl-one/domain";
import { expect, it } from "vitest";
import {
  callOffCovered,
  callOffProblem,
  emptyCallOff,
  filledCallOffs,
  nextCallOff,
  stepDate,
} from "../src/components/orders/call-off-rows.tsx";
import {
  lineInput,
  newLine,
  parsePrice,
  priceNote,
  savedPriceText,
} from "../src/components/orders/entry/line-draft.ts";
import { sharedDueDate } from "../src/components/orders/entry/shared-due-date.ts";

it("rounds a price to the 3 decimals it is kept at", () => {
  expect(parsePrice("0.123456")).toBe(0.123);
  expect(parsePrice("0")).toBe(0);
  expect(parsePrice("")).toBeNull();
});

it("shows a price left in its box as the line will save it", () => {
  expect(savedPriceText("6.2156")).toBe("6.216");
  expect(savedPriceText("$1,234.50")).toBe("$1,234.50");
  expect(savedPriceText("1.50")).toBe("1.50");
  expect(savedPriceText("")).toBe("");
  expect(savedPriceText("abc")).toBe("abc");
});

it("refuses a call-off of part of a box", () => {
  const row = { ...emptyCallOff(0), dueOn: "2033-04-01", quantity: "100.5" };
  expect(callOffProblem([row], 1000)).toBe("Call-off 1: enter a whole quantity, like 2500");
  expect(callOffProblem([{ ...row, quantity: "1,000" }], 1000)).toBeNull();
});

it("lets a call-off that shipped over stay as it was, and only stops it being lowered", () => {
  const over = {
    ...emptyCallOff(0),
    id: 1,
    dueOn: "2033-04-01",
    quantity: "1000",
    savedQty: 1000,
    despatchedQty: 1050,
  };
  const next = { ...emptyCallOff(1), dueOn: "2033-05-01", quantity: "1900" };
  expect(callOffProblem([over, next], 3000)).toBeNull();
  // 1,050 went, so 50 of the 3,000 are left to call off, not 100.
  expect(callOffCovered([over, next])).toBe(2950);
  expect(callOffProblem([{ ...over, quantity: "900" }, next], 3000)).toBe(
    "Call-off 1 has 1,050 shipped; it can't be less",
  );
});

it("fills in the call-offs of all that is left, in one go", () => {
  const first = { ...emptyCallOff(0), dueOn: "2033-04-01", quantity: "500", reference: "ZZ-1" };
  const fill = { each: 1000, step: "week" as const, from: "2033-04-08" };
  expect(
    filledCallOffs([first, emptyCallOff(1)], fill, 2500).map((r) => [r.dueOn, r.quantity]),
  ).toEqual([
    ["2033-04-01", "500"],
    ["2033-04-08", "1000"],
    ["2033-04-15", "1000"],
    ["2033-04-22", "500"],
  ]);
  const rows = filledCallOffs([first], { ...fill, each: 1 }, 5000);
  expect(rows).toHaveLength(200);
  expect(new Set(rows.map((r) => r.key)).size).toBe(200);
  expect([0, 1, 2].map((n) => stepDate("2033-01-31", "month", n))).toEqual([
    "2033-01-31",
    "2033-02-28",
    "2033-03-31",
  ]);
});

it("starts the next call-off from the last: as many, or what is left, a week later", () => {
  const last = { ...emptyCallOff(3), dueOn: "2033-04-01", quantity: "1,000" };
  expect(nextCallOff([last], 5000)).toMatchObject({
    key: 4,
    dueOn: "2033-04-08",
    quantity: "1000",
  });
  expect(nextCallOff([last], 300).quantity).toBe("300");
  expect(nextCallOff([last], 0).quantity).toBe("");
  expect(nextCallOff([], 5000)).toEqual(emptyCallOff(0));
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
  // Ten times the break would have been quoted lower.
  expect(note(4999, of500)?.check).toBe(false);
  expect(note(5000, of500)).toEqual({
    text: "The price for 500, far fewer than this: check the price",
    check: true,
  });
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
