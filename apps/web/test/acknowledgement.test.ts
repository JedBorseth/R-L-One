import { expect, it } from "vitest";
import {
  cancelledAck,
  fullAck,
  longAck,
  unbrokenAck,
} from "../scripts/pdf/acknowledgement-fixtures.ts";
import {
  acknowledgementText,
  changeTexts,
  overUnderText,
} from "../src/components/orders/acknowledgement-wording.ts";

/**
 * What an acknowledgement promises about quantities, and its "Copy text", which goes to the
 * customer in place of the PDF and so has to say what the PDF does.
 */

it("never tells a customer who takes the exact quantity that it may run over", () => {
  const [first, ...rest] = fullAck.lines;
  expect(overUnderText(longAck)).toMatch(/^Quantities may run 10% over or under/);
  expect(overUnderText(fullAck)).toBe(
    "Line 1 is for the exact quantity: we ship no more than ordered. Other quantities may run 10% over or under and are invoiced as shipped.",
  );
  expect(
    overUnderText({ ...fullAck, lines: [first!, ...rest.map((l) => ({ ...l, exactQty: true }))] }),
  ).not.toContain("over or under");
});

it("copies as text what the PDF says of each line", () => {
  const text = acknowledgementText(fullAck);
  for (const said of [
    "ZZFRESH-001",
    "BERRY-FLAT-A",
    "Your PO ZZ-PO-77121",
    "ZZ-DOCK-8841",
    "Exact quantity: no more than ordered",
    "Disposable pallets",
    "Special instructions:",
    "Call the receiving dock 30 minutes before arrival; no deliveries on Fridays.",
  ]) {
    expect(text).toContain(said);
  }
  // A line due on a day of its own says so; one due with the order doesn't.
  const later = longAck.lines.filter((l) => l.dueOn !== longAck.shipBy);
  expect(later.length).toBeGreaterThan(0);
  expect(acknowledgementText(longAck).match(/ {2}Ships /g)).toHaveLength(later.length);
  // Nothing is cut short.
  expect(acknowledgementText(unbrokenAck)).toContain(unbrokenAck.lines[0]!.description);
  for (const word of longAck.lines[1]!.description.split(" ")) {
    expect(acknowledgementText(longAck)).toContain(word);
  }
});

it("numbers the lines its closing words go by, and says which are rush", () => {
  const [first, ...rest] = fullAck.lines;
  const text = acknowledgementText({ ...fullAck, lines: [{ ...first!, rush: true }, ...rest] });
  expect(text).toMatch(/^1\. RSC/m);
  expect(text).toMatch(/^2\. /m);
  expect(text.match(/^ {2}Rush$/gm)).toHaveLength(1);
});

it("lists what a cancelled order was for, and asks nothing for it", () => {
  const text = acknowledgementText(cancelledAck);
  expect(text).toContain("this order will not be made or shipped");
  expect(text).toContain("ZZGONE-1");
  expect(text).toMatch(/2,000 .*Cancelled/);
  expect(text).not.toContain("ZZ cutting die");
  expect(text).not.toContain("over or under");
  expect(text).not.toContain("Pallets (estimate)");
});

it("lists each item's pallets under it, before the next item and the charges", () => {
  const text = acknowledgementText(fullAck);
  const palletised = fullAck.lines.filter((l) => l.palletPrice !== null);
  expect(palletised.length).toBeGreaterThan(1);
  // What follows each item, up to the next one: the charges come after the last.
  const parts = text.split(/^ {2}Item /m).slice(1);
  expect(parts).toHaveLength(fullAck.lines.length);
  fullAck.lines.forEach((l, i) => {
    const [items, charges] = parts[i]!.split(fullAck.charges[0]!.description);
    expect(items!.match(/^Pallets/gm) ?? []).toHaveLength(l.palletPrice === null ? 0 : 1);
    expect(charges ?? "").not.toMatch(/^Pallets \(/m);
  });
  expect(text).not.toMatch(/Pallets for line/);
  expect(text).toContain("Pallets are not in the total");
});

it("says it is revised, and what changed, in the customer's words", () => {
  const revised = {
    ...fullAck,
    revision: 1,
    changes: [
      { lineNo: 1, field: "price", what: "ZZ box", from: 1.5, to: 1.75 },
      { lineNo: 1, field: "due", what: "ZZ box", from: "2033-03-04", to: "2033-03-11" },
      { lineNo: 2, field: "line_added", what: "ZZ lid", from: null, to: 500 },
      { lineNo: null, field: "charge", what: "ZZ die", from: 250, to: null },
    ],
  } as const;
  expect(acknowledgementText(revised)).toMatch(/ACKNOWLEDGEMENT \d+ - REVISED$/m);
  expect(changeTexts(revised)).toEqual([
    "Line 1 price: 1.750, was 1.500",
    "Line 1 ship date: 03/11/33, was 03/04/33",
    "Line 2 added: ZZ lid, 500",
    "Charge, ZZ die taken off",
  ]);
  // Somebody who may not see prices is told that one changed.
  const hidden = { ...revised, changes: [{ ...revised.changes[0], from: null, to: null }] };
  expect(changeTexts(hidden)).toEqual(["Line 1 price changed"]);
  expect(acknowledgementText(fullAck)).not.toMatch(/REVISED|replaces/);
});

it("says what a line in deliveries still leaves to be called off", () => {
  const [first, ...rest] = longAck.lines;
  const release = { seq: 1, dueOn: first!.dueOn, reference: "" };
  const withReleases = (quantity: number) =>
    acknowledgementText({
      ...longAck,
      lines: [{ ...first!, quantity: 5000, callOffs: [{ ...release, quantity }] }, ...rest],
    });
  expect(withReleases(1000)).toContain("4,000 still to be called off");
  expect(withReleases(5000)).not.toContain("still to be called off");
});
