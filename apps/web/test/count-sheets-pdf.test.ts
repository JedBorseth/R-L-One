import { StocktakeDetail, StocktakeLine, StocktakePallet } from "@rl-one/domain";
import { extractText, getDocumentProxy } from "unpdf";
import { beforeAll, expect, it, vi } from "vitest";
import { countSheetsPdfFile } from "@/components/pdf/report/report-pdf-file";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";

// PDF renders outlast vitest's 5 s on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  registerNodePdfFonts();
});

it("prints a blank for every pallet, and no costs", async () => {
  const line = (id: number, partNo: string, bookQty: number, size: number | null = null) =>
    new StocktakeLine({
      id,
      partId: id,
      partNo,
      kind: "other",
      description: "ZZ counted widget",
      width16ths: size,
      length16ths: size,
      unitCode: "EAC",
      customerCode: null,
      customerName: null,
      customerRef: null,
      locationCode: "ZZ-BAY",
      sheetNo: 1,
      bookQty,
      currentQty: bookQty,
      movedSince: null,
      countedQty: null,
      counts: 0,
      missedPallets: 0,
      variance: null,
      unitCost: 98.76,
      countedValue: null,
      varianceValue: null,
      lastCountedAt: null,
      lastCountedBy: null,
      addedDuringCount: false,
      postedDelta: null,
    });
  const lines = [line(1, "ZZ-MANY", 3000), line(2, "ZZ-ONE", 40), line(3, "ZZ-SHEET", 60, 640)];
  const pallets = [
    ...Array.from({ length: 30 }, (_, i) => ({ lineId: 1, palletId: 9001 + i, quantity: 100 })),
    { lineId: 2, palletId: 9100, quantity: 40 },
    ...[9201, 9202, 9203].map((palletId) => ({ lineId: 3, palletId, quantity: 20 })),
  ].map((p) => new StocktakePallet(p));
  const stocktake = new StocktakeDetail({
    id: 77,
    description: "ZZ count",
    scope: "material",
    locationCode: "ZZ-BAY",
    customerCode: null,
    status: "counting",
    frozenAt: new Date(),
    createdBy: null,
    postedAt: null,
    postedBy: null,
    lineCount: 2,
    countedLines: 0,
    varianceLines: 0,
    varianceValue: 0,
    bookValue: 1234.5,
    countedValue: 0,
    counters: 0,
    sheets: 1,
    linesPerSheet: null,
    lines,
  });
  const file = await countSheetsPdfFile({ stocktake, pallets, lines, showing: [] });
  const pdf = await getDocumentProxy(new Uint8Array(await file.blob.arrayBuffer()));
  const { text } = await extractText(pdf, { mergePages: true });
  for (const { palletId } of pallets) expect(text).toMatch(new RegExp(`P${palletId}\\b[^P]*_{10}`));
  // Its pallets run over a page, so each says what it is of.
  expect(text.split("ZZ-MANY")).toHaveLength(31);
  // One sheet size is stocked in several boards: every row names its board, not only the size.
  expect(text.split("ZZ-SHEET")).toHaveLength(4);
  expect(text).toContain("Stock found that isn't listed above");
  expect(text).not.toMatch(/98\.76|1,234\.50|\$/);
});
