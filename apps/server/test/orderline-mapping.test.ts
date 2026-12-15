import { describe, expect, it } from "@effect/vitest";
import {
  accountCode,
  boardPartNo,
  handWorkOf,
  int,
  invoiceStatus,
  parseAddress,
  parseBoardPartNo,
  parseFinishedPartNo,
  priceBandColumns,
  routingMachines,
  sixteenths,
  unitForPer,
  unitPerValue,
} from "../src/orderline-import/mapping.ts";

describe("OrderlineBOX value mapping", () => {
  it("reads document numbers and account codes", () => {
    expect(int("300134")).toBe(300134);
    expect(int(" 00000012 ")).toBe(12);
    expect(int("30-01")).toBeNull();
    expect(accountCode("zzc1")).toBe("ZZC1");
    expect(accountCode("ZZ C1")).toBeNull();
    // A leading mark RL One's codes can't hold is dropped.
    expect(accountCode("#ZZ12001")).toBe("ZZ12001");
    expect(accountCode("#")).toBeNull();
    expect(accountCode("ZZ12345678901")).toBeNull();
  });

  it("knows hand-work centres by their descriptions", () => {
    expect(handWorkOf("Hand Assembly 8 cells")).toEqual(["assembler"]);
    expect(handWorkOf("Stripping - hard")).toEqual(["stripper"]);
    expect(handWorkOf("LABOUR ONLY")).toEqual(["hand_work"]);
    expect(handWorkOf("Hand Die Cutter")).toEqual([]);
  });

  it("reads OrderlineBOX's unit values the way RL One prices", () => {
    expect(unitPerValue(99999)).toBe(0); // a lot price
    expect(unitPerValue(0)).toBe(1); // pallet, case: per one
    expect(unitPerValue(1000)).toBe(1000);
    expect(unitPerValue(null)).toBe(1);
  });

  it("names parts the way RL One does", () => {
    expect(parseFinishedPartNo("200247.001")).toEqual({ specNo: 200247, versionNo: 1 });
    expect(parseFinishedPartNo("200247")).toBeNull();
    // Inches in the stock code, sixteenths in the short form.
    expect(parseBoardPartNo("ZZ 32 B W-48.0000 x80.0000")).toEqual({
      grade: "ZZ 32 B W",
      deckle16: 768,
      chop16: 1280,
    });
    expect(parseBoardPartNo("ZZ 32 B W-0768x1280")).toEqual({
      grade: "ZZ 32 B W",
      deckle16: 768,
      chop16: 1280,
    });
    expect(parseBoardPartNo("ZZ tape")).toBeNull();
    expect(boardPartNo("ZZ 32 B W", 768, 1280)).toBe("ZZ 32 B W-0768x1280");
    expect(sixteenths(12.5)).toBe(200);
  });

  it("maps price units, routings and invoice states", () => {
    expect([0, 1, 100, 1000, 7].map(unitForPer)).toEqual(["LOT", "EAC", "HUN", "THO", null]);
    expect(routingMachines("JMP ~ GL1")).toEqual(["JMP", "GL1"]);
    expect(routingMachines("BOUGHT IN")).toEqual([]);
    const queues = { awaitingPrint: false, notPosted: false };
    expect(invoiceStatus("", { ...queues, awaitingPrint: true })).toBe("pending");
    expect(invoiceStatus("PRINTED", { ...queues, notPosted: true })).toBe("issued");
    expect(invoiceStatus("UPDATED", queues)).toBe("posted");
  });

  it("splits free address lines into street, city and province", () => {
    expect(parseAddress(["1 Test Road", "Red Deer AB"], 4)).toMatchObject({
      lines: ["1 Test Road"],
      city: "Red Deer",
      region: "AB",
      country: "CA",
      placed: true,
    });
    expect(parseAddress(["1 Test Road", "Calgary", "Alberta", "Canada"], 4)).toMatchObject({
      lines: ["1 Test Road"],
      city: "Calgary",
      region: "AB",
    });
    expect(parseAddress(["9 Test Ave", "Fargo, ND"], 4)).toMatchObject({
      city: "Fargo",
      region: "ND",
      country: "US",
    });
    // A lone street line ending in a state-like word stays a street line.
    expect(parseAddress(["12 Main St NE"], 4)).toMatchObject({
      lines: ["12 Main St NE"],
      placed: false,
    });
  });

  it("recognises price band columns", () => {
    expect(priceBandColumns(["material", "0_to_999", "1000_to_4999"])).toEqual([
      { column: "0_to_999", from: 0, to: 999 },
      { column: "1000_to_4999", from: 1000, to: 4999 },
    ]);
  });
});
