import { describe, expect, it } from "vitest";
import { normalisePoRef } from "../src/BoardLot.ts";
import {
  disguisedItemCode,
  linesNeedingItem,
  poLineItemCode,
  poNoOfRef,
  supplierPoRef,
  withoutItemCode,
} from "../src/PoItemCode.ts";

describe("disguisedItemCode", () => {
  it("is the first letter, the number, then the last letter", () => {
    expect(disguisedItemCode("ZZA1014")).toBe("Z1014A");
    expect(disguisedItemCode("ZZX1000")).toBe("Z1000X");
    expect(disguisedItemCode("ZZQX1006")).toBe("Z1006X");
    expect(disguisedItemCode("ZQ1000")).toBe("Z1000Q");
  });

  it("keeps an older number's digits and whatever follows them", () => {
    expect(disguisedItemCode("ZZA237")).toBe("Z237A");
    expect(disguisedItemCode("ZZA342B")).toBe("Z342BA");
    expect(disguisedItemCode("ZZL5.3A")).toBe("Z5.3AL");
  });

  it("takes the item's own letters, whatever the customer's prefix is now", () => {
    // A customer whose prefix changed from ZZA to ZZB still has items numbered ZZA...
    expect(disguisedItemCode("ZZA1014")).toBe("Z1014A");
  });

  it("gives nothing for a number that is not letters then digits", () => {
    expect(disguisedItemCode("1014")).toBeNull();
    expect(disguisedItemCode("ZZA")).toBeNull();
    expect(disguisedItemCode("ZZA-100")).toBeNull();
    expect(disguisedItemCode("")).toBeNull();
  });
});

describe("poLineItemCode", () => {
  it("is the item's code until the PO is sent", () => {
    expect(poLineItemCode({ itemNo: "ZZA1014", sentItemCode: null })).toBe("Z1014A");
  });

  it("stays as sent after the item is renumbered", () => {
    expect(poLineItemCode({ itemNo: "ZZB1002", sentItemCode: "Z1014A" })).toBe("Z1014A");
  });

  it("stays off a line that went to the supplier without one", () => {
    expect(poLineItemCode({ itemNo: "ZZA1014", sentItemCode: "" })).toBeNull();
  });

  it("is nothing for stock sheets", () => {
    expect(poLineItemCode({ itemNo: null, sentItemCode: null })).toBeNull();
  });
});

describe("supplier PO references", () => {
  it("puts the code after the PO number", () => {
    expect(supplierPoRef(70158, "Z1014A")).toBe("70158-Z1014A");
    expect(supplierPoRef(70158, null)).toBe("70158");
  });

  it("finds the PO number in a full reference, as typed from a load tag", () => {
    expect(poNoOfRef("70158-Z1014A")).toBe(70158);
    expect(poNoOfRef(" 70158 - z342ba ")).toBe(70158);
    expect(poNoOfRef("70158-Z5.3AL")).toBe(70158);
    expect(poNoOfRef("70158")).toBeNull();
    expect(poNoOfRef("70158-2")).toBeNull();
    expect(poNoOfRef("ZZA1014")).toBeNull();
  });

  it("cuts typed text back to the PO number, and leaves anything else alone", () => {
    expect(withoutItemCode("70158-Z1014A")).toBe("70158");
    expect(withoutItemCode("ZZACME")).toBe("ZZACME");
  });

  it("is the same lot of board, with or without the code", () => {
    expect(normalisePoRef("70158-Z1014A")).toBe("70158");
    expect(normalisePoRef("PO 70158-Z1014A")).toBe("70158");
    expect(normalisePoRef("70158")).toBe("70158");
  });
});

describe("linesNeedingItem", () => {
  const line = (patch: Partial<Parameters<typeof linesNeedingItem>[0]["lines"][number]>) => ({
    lineNo: 1,
    status: "open",
    priceBasis: "per_msf",
    worksOrderNo: null,
    salesOrderLineId: null,
    itemNo: null,
    sentItemCode: null,
    ...patch,
  });

  it("asks for the item on a customer order's sheets that have none", () => {
    const order = {
      type: "board",
      salesOrderNo: 5001,
      lines: [line({ lineNo: 1, itemNo: "ZZA1014" }), line({ lineNo: 2 })],
    };
    expect(linesNeedingItem(order).map((l) => l.lineNo)).toEqual([2]);
  });

  it("asks nothing of stock sheets", () => {
    expect(linesNeedingItem({ type: "board", salesOrderNo: null, lines: [line({})] })).toEqual([]);
  });

  it("asks nothing of lines already sent, closed or cancelled, or of other POs", () => {
    const order = {
      type: "board",
      salesOrderNo: 5001,
      lines: [
        line({ lineNo: 1, sentItemCode: "" }),
        line({ lineNo: 2, status: "complete" }),
        line({ lineNo: 3, status: "cancelled" }),
        line({ lineNo: 4, priceBasis: "per_ton" }),
      ],
    };
    expect(linesNeedingItem(order)).toEqual([]);
    expect(linesNeedingItem({ ...order, type: "sundry", lines: [line({})] })).toEqual([]);
  });
});
