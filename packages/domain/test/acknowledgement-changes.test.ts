import { expect, it } from "vitest";
import { type AckSnapshot, acknowledgementChanges } from "../src/AcknowledgementChanges.ts";

const sent: AckSnapshot = {
  customerPo: "ZZ-1",
  shipTo: "ZZ Dock",
  specialInstructions: "",
  lines: [
    {
      lineNo: 1,
      partNo: "ZZ100",
      description: "ZZ box",
      quantity: 500,
      price: 1.5,
      priceUnitText: "each",
      dueOn: "2033-03-04",
      customerPo: "ZZ-1",
    },
    {
      lineNo: 2,
      partNo: "ZZ200",
      description: "ZZ tray",
      quantity: 100,
      price: 2,
      priceUnitText: "each",
      dueOn: "2033-03-04",
      customerPo: "ZZ-1",
    },
  ],
  charges: [
    { description: "ZZ die", value: 250 },
    { description: "Freight", value: 40 },
  ],
};

it("tells nothing of an acknowledgement that says what the last one did", () => {
  expect(
    acknowledgementChanges(sent, { ...sent, lines: sent.lines.map((l) => ({ ...l })) }),
  ).toEqual([]);
});

it("tells each thing that differs: lines by number, charges by name, a price with its unit", () => {
  const [one] = sent.lines;
  const changes = acknowledgementChanges(sent, {
    ...sent,
    lines: [
      { ...one!, quantity: 600, price: 1250, priceUnitText: "per 1,000" },
      { ...one!, lineNo: 3, description: "ZZ lid", quantity: 50 },
    ],
    charges: [
      { description: "Freight", value: 60 },
      { description: "ZZ plates", value: 90 },
    ],
  });
  expect(changes.map((c) => [c.lineNo, c.field, c.from, c.to])).toEqual([
    [1, "quantity", 500, 600],
    [1, "price", "1.5 each", "1250 per 1,000"],
    [3, "line_added", null, 50],
    [2, "line_removed", 100, null],
    [null, "charge", 40, 60],
    [null, "charge", null, 90],
    [null, "charge", 250, null],
  ]);
});
