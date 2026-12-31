import { describe, expect, it } from "@effect/vitest";
import {
  accountCode,
  accountTaxCode,
  blankLayout,
  boardPartNo,
  handHoles,
  handWorkOf,
  int,
  invoiceStatus,
  noteText,
  oldItemNumbers,
  parseAddress,
  parseBoardPartNo,
  parseFinishedPartNo,
  priceBandColumns,
  routingMachines,
  scores,
  shroud,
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

  it("gives accounts accounting's letter tax codes for OrderlineBOX's numeric ones", () => {
    expect(accountTaxCode("1")).toBe("G");
    expect(accountTaxCode(" 4 ")).toBe("Z");
    expect(accountTaxCode("5")).toBe("GE");
    // Code 3's rate is not known: accounting decides it.
    expect(accountTaxCode("3")).toBe("3");
    expect(accountTaxCode("GP")).toBe("GP");
    expect(accountTaxCode(null)).toBe("");
  });

  it("knows hand-work centres by their descriptions", () => {
    expect(handWorkOf("Hand Assembly 8 cells")).toEqual(["assembler"]);
    expect(handWorkOf("Stripping - hard")).toEqual(["stripper"]);
    expect(handWorkOf("LABOUR ONLY")).toEqual(["hand_work"]);
    expect(handWorkOf("Hand Die Cutter")).toEqual([]);
  });

  it("reads OrderlineBOX's unit values the way RL One prices", () => {
    expect(unitPerValue(1000)).toBe(1000);
    expect(unitPerValue(null)).toBe(1);
  });

  it("joins a note's 30-letter lines back into what was typed", () => {
    // Cut through a word, a number and beside a space.
    expect(noteText("ZZ see drawing for pallet INST\nRUCTIONS")).toBe(
      "ZZ see drawing for pallet INSTRUCTIONS",
    );
    expect(noteText("ZZ extra scores @ 2.625,3.5, 6\n.375 and 12.5 in from the left\n edge")).toBe(
      "ZZ extra scores @ 2.625,3.5, 6.375 and 12.5 in from the left edge",
    );
    // Padded out to 30, it was a line of its own; a shorter or longer one was never cut.
    expect(noteText("ZZ die charge: $15            \n$1 per pallet")).toBe(
      "ZZ die charge: $15\n$1 per pallet",
    );
    expect(noteText("ZZ four out\nZZ labour only")).toBe("ZZ four out\nZZ labour only");
    expect(noteText(null)).toBe("");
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
    expect(invoiceStatus("UPDATED", queues)).toBe("posted");
  });

  it("reads a blank's scores, hand holes and shroud", () => {
    expect(scores([2, 22.625, 2])).toEqual([32, 362, 32]);
    // OrderlineBOX's lone 0 means none.
    expect(scores([0])).toEqual([]);
    expect(scores(null)).toEqual([]);
    expect([handHoles(""), handHoles("cut_and_creased"), handHoles("ZZ")]).toEqual([
      "none",
      "cut_and_creased",
      null,
    ]);
    expect([shroud(null), shroud("base"), shroud("base_and_top"), shroud("ZZ")]).toEqual([
      "none",
      "base",
      "both",
      null,
    ]);
  });

  describe("blankLayout", () => {
    const blank = {
      width: 324,
      length: 848,
      trimDeckle: 0,
      trimChop: 0,
      outDeckle: 1,
      outChop: 1,
      blanksPerSheet: 1,
      millScores: [],
      crossScores: [],
      stockBoard: null,
    };
    /** The sheet RL One orders for a spec, and the boxes it counts on cutting from it. */
    const sheet = (b: ReturnType<typeof blankLayout>, trim = { deckle: 0, chop: 0 }) => [
      b.sheetDeckle16ths || b.blankWidth16ths * b.numberOutDeckle + trim.deckle,
      b.sheetChop16ths || b.blankLength16ths * b.numberOutChop + trim.chop,
      b.numberOutDeckle * b.numberOutChop,
    ];

    it("keeps a blank of one box as it is", () => {
      const b = blankLayout(blank);
      expect([b.blankWidth16ths, b.blankLength16ths]).toEqual([324, 848]);
      expect(sheet(b)).toEqual([324, 848, 1]);
    });

    it("orders OrderlineBOX's blank, not a multiple of it, for several boxes out", () => {
      // 39" x 90", 15 boxes of 13" x 18": one sheet is 39" x 90", not 117" x 450".
      const scored = blankLayout({
        ...blank,
        width: 624,
        length: 1440,
        outDeckle: 3,
        outChop: 5,
        millScores: [208],
        crossScores: [288],
      });
      expect([scored.blankWidth16ths, scored.blankLength16ths]).toEqual([208, 288]);
      expect(sheet(scored)).toEqual([624, 1440, 15]);
      // Die cut, so no scores: one box is the blank less trim, shared out.
      const trim = { deckle: 16, chop: 16 };
      const dieCut = blankLayout({
        ...blank,
        width: 563,
        length: 1838,
        outDeckle: 2,
        trimDeckle: trim.deckle,
        trimChop: trim.chop,
      });
      expect([dieCut.blankWidth16ths, dieCut.blankLength16ths]).toEqual([274, 1822]);
      expect(sheet(dieCut, trim)).toEqual([563, 1838, 2]);
    });

    it("counts every box from a stock sheet", () => {
      // 12 blanks of 2 boxes from a 48" x 96" sheet.
      const b = blankLayout({
        ...blank,
        width: 198,
        length: 380,
        outChop: 2,
        blanksPerSheet: 12,
        stockBoard: { deckle16: 768, chop16: 1536 },
      });
      expect(b).toMatchObject({ numberOutDeckle: 3, numberOutChop: 8, laidOut: true });
      expect([b.sheetDeckle16ths, b.sheetChop16ths]).toEqual([0, 0]);
      // Blanks that only fit turned still give the right number from a sheet.
      const turned = blankLayout({
        ...blank,
        width: 700,
        length: 400,
        blanksPerSheet: 4,
        stockBoard: { deckle16: 800, chop16: 1400 },
      });
      expect(turned.laidOut).toBe(false);
      expect(turned.numberOutDeckle * turned.numberOutChop).toBe(4);
    });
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
