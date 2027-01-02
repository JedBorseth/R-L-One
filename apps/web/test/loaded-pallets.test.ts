import type { LinePallet } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { loadsOf, palletsToSend } from "@/components/despatch/loaded-pallets";
import { pickLines } from "@/components/despatch/pdf/draft-bol-pdf";
import { palletBarcode } from "@/components/stock/load-tags";
import { palletNumber } from "@/components/stock/move-pallet-dialog";

const pallet = (palletId: number, quantity: number): LinePallet => ({
  palletId,
  quantity,
  locationCode: "ZZ-A",
  worksOrderNo: null,
  walk: palletId,
  onDraftNo: null,
});

describe("the pallets a shipment is said to come off", () => {
  it("gives no pallet's stock to two lines of one item", () => {
    const pallets = [pallet(1, 60), pallet(2, 60)];
    const [first, second] = loadsOf(
      [
        { salesOrderLineId: 1, quantity: 50, chosen: [{ palletId: 2, quantity: 50 }] },
        { salesOrderLineId: 2, quantity: 65, chosen: [] },
      ],
      [
        { salesOrderLineId: 1, pallets },
        { salesOrderLineId: 2, pallets },
      ],
    );
    expect(first!.takes).toEqual([{ palletId: 2, quantity: 50 }]);
    expect(second!.pallets.map((p) => [p.palletId, p.quantity])).toEqual([
      [1, 60],
      [2, 10],
    ]);
    expect(palletsToSend(second, 65)).toEqual({
      pallets: [
        { palletId: 1, quantity: 60 },
        { palletId: 2, quantity: 5 },
      ],
    });
  });

  it("names none while they don't come to the quantity, so the server says what is wrong", () => {
    const [short] = loadsOf(
      [{ salesOrderLineId: 1, quantity: 80, chosen: [] }],
      [{ salesOrderLineId: 1, pallets: [pallet(1, 60)] }],
    );
    expect(palletsToSend(short, 80)).toEqual({});
    expect(palletsToSend(undefined, 80)).toEqual({});
  });
});

describe("the pick list", () => {
  const plain = (picks: Parameters<typeof pickLines>[0]) =>
    pickLines(picks).map((line) => line.replaceAll("\u00a0", " "));

  it("names every pallet, however many, in the order walked", () => {
    const picks = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        palletId: i + 1,
        quantity: 250,
        locationCode: i < 6 ? "ZZ-A" : "ZZ-B",
      }));
    expect(plain(picks(2))).toEqual(["#1 × 250 ZZ-A", "#2 × 250 ZZ-A"]);
    expect(plain(picks(10))).toEqual([
      "ZZ-A, 250 each: #1 #2 #3 #4 #5 #6",
      "ZZ-B, 250 each: #7 #8 #9 #10",
    ]);
  });
});

describe("a pallet's number", () => {
  it("is read as the tag and the app write it", () => {
    expect(["274", "#274", " # 274 ", "P274"].map(palletNumber)).toEqual([274, 274, 274, 274]);
    // What its tag's barcode says now, and what it said before.
    expect([palletBarcode(274), palletNumber(palletBarcode(274))]).toEqual(["P274", 274]);
    expect(["", "0", "ZZ-A", "27.4"].map(palletNumber)).toEqual([null, null, null, null]);
  });
});
