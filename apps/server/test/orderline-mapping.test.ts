import { describe, expect, it } from "@effect/vitest";
import {
  accountCode,
  boardPartNo,
  handWorkOf,
  int,
  invoiceStatus,
  oldItemNumbers,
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

  describe("old item numbers", () => {
    const read = (
      specs: ReadonlyArray<readonly [customer: string, customerRef: string, altRef?: string]>,
    ) => {
      const items = specs.map(([customer, customerRef, altRef = ""], i) => ({
        specNo: i + 1,
        customer,
        customerRef,
        altRef,
      }));
      const { numbers, prefixes, shared } = oldItemNumbers(items);
      return { numbers: items.map((i) => numbers.get(i.specNo) ?? null), prefixes, shared };
    };

    it("finds the customer's number anywhere in the references", () => {
      const refs = [
        ["ZZP001", "232130 - ZZP238"],
        ["ZZP001", "zzp349"],
        ["ZZP001", "4395-ZZP56B"],
        ["ZZP001", "800009 - ZZP5.3A"],
        ["ZZP001", "R760", "ZZP240"],
        ["ZZP001", "ZZP2-VAN - 9pc"],
      ] as const;
      expect(read(refs).numbers).toEqual([
        "ZZP238",
        "ZZP349",
        "ZZP56B",
        "ZZP5.3A",
        "ZZP240",
        "ZZP2-VAN",
      ]);
    });

    it("leaves out other people's references and numbers that were cut short", () => {
      expect(
        read([
          ["ZZP001", "BOX-522608"],
          ["ZZP001", "24269102 - CP146"],
          ["ZZP001", "191178 12 Cell Partition"],
          ["ZZP001", "Triple Wall Sleeve - ZZP2"],
          ["12001", "ZZP9"],
        ]).numbers,
      ).toEqual([null, null, null, null, null]);
    });

    it("takes letters an account uses that are not its code's", () => {
      const { numbers, prefixes } = read([
        ["ZDEV01", "ZVG5A 3 Tier Pad"],
        ["ZDEV01", "ZVG5B 4 Tier Pad"],
        ["ZH0001", "Staple Strips - ZHW2B"],
        ["ZK0001", "ZQ7"],
      ]);
      expect(numbers).toEqual(["ZVG5A", "ZVG5B", "ZHW2B", null]);
      expect([...prefixes]).toEqual([
        ["ZDEV01", "ZVG"],
        ["ZH0001", "ZHW"],
      ]);
    });

    it("tells apart items that share one number", () => {
      const { numbers, shared } = read([
        ["ZZK001", "ZZK3C Side Panel"],
        ["ZZK001", "ZZK3C End Pad"],
        ["ZZK001", "ZZK3D Side Panel", "ZZK3D-001"],
        ["ZZK001", "ZZK3D End Pad", "ZZK3D-002"],
      ]);
      expect(numbers).toEqual(["ZZK3C-001", "ZZK3C-002", "ZZK3D-001", "ZZK3D-002"]);
      expect([...shared]).toEqual([1, 2]);
    });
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
