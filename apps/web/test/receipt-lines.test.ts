import { PrintedAddress, type StopLine } from "@rl-one/domain";
import { expect, it } from "vitest";
import { wrapText } from "../src/components/driver/receipt.ts";
import {
  customerCopyLines,
  goodsLines,
  paperName,
  shownLines,
  stopName,
} from "../src/components/driver/receipt-lines.ts";

/** What the signed copies of a delivery say, and what a blind load must never say. ZZ data only. */

const line = (despatchLineId: number, quantity: number, partNo: string, description: string) =>
  ({ despatchLineId, quantity, partNo, description }) as StopLine;

const stop = {
  blind: false,
  despatchNo: 77,
  customerName: "ZZ Reseller",
  customerPos: ["ZZ-PO-1"],
  deliverTo: new PrintedAddress({
    name: "ZZ End Customer",
    lines: ["9 ZZ Yard"],
    city: "Othertown",
    region: "BC",
    postcode: "V0V 0V0",
    country: "CA",
    phone: "",
  }),
  lines: [line(1, 150, "ZZ-RL-1", "Tray"), line(2, 1200, "ZZ-RL-2", "Lid")],
};
const signed = {
  receiverName: "ZZ Receiver",
  capturedAt: new Date("2033-04-01T20:00:00Z"),
  shortLines: [],
};

it("lists the goods on the customer's copy, and what a short delivery was short", () => {
  const good = customerCopyLines(stop, { ...signed, outcome: "delivered" });
  expect(good).toContain("Ship to: ZZ End Customer, 9 ZZ Yard, Othertown BC V0V 0V0");
  expect(good).toContain("150 × ZZ-RL-1 Tray");
  expect(good).toContain("1,200 × ZZ-RL-2 Lid");
  expect(good.at(-1)).toContain("ZZ Receiver");

  const short = customerCopyLines(stop, {
    ...signed,
    outcome: "short",
    shortLines: [{ despatchLineId: 1, delivered: 140 }],
  });
  expect(short).toContain("Short: 140 of 150 × ZZ-RL-1 Tray");
  expect(short).toContain("1,200 × ZZ-RL-2 Lid");
  expect(short.some((l) => l.startsWith("Delivered short: "))).toBe(true);
});

it("names on a blind load only what its packing slip does", () => {
  const blind = { ...stop, blind: true };
  expect(paperName(blind)).toBe("Packing slip 77");
  expect(stopName(blind)).toBe("ZZ End Customer");
  expect(goodsLines(shownLines(blind), [])).toEqual(["150 × Tray", "1,200 × Lid"]);
  const copy = customerCopyLines(blind, { ...signed, outcome: "delivered" }).join("\n");
  expect(copy).not.toMatch(/ZZ Reseller|ZZ-RL|BOL/);

  expect(paperName(stop)).toBe("BOL 77");
  expect(stopName(stop)).toBe("ZZ Reseller");
  // Stops a phone kept from before this was sent are not blind, as far as it knows.
  expect(stopName({ customerName: "ZZ Reseller", deliverTo: stop.deliverTo })).toBe("ZZ Reseller");
});

it("breaks a long line between words, and leaves a long word whole", () => {
  const letters = (text: string) => text.length;
  expect(wrapText("150 × ZZ-RL-1 Tray", 10, letters)).toEqual(["150 ×", "ZZ-RL-1", "Tray"]);
  expect(wrapText("a ZZLONGERTHANTEN b", 10, letters)).toEqual(["a", "ZZLONGERTHANTEN", "b"]);
  expect(wrapText("short", 10, letters)).toEqual(["short"]);
});
