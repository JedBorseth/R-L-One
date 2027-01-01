import { type DespatchDetail, lotUnitValue } from "@rl-one/domain";
import { extractText, getDocumentProxy, getMeta } from "unpdf";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { bolsFileName, bolsTitle } from "@/components/despatch/bol-copy";
import { bolPdfFile, draftBolPdfFile } from "@/components/despatch/pdf/bol-pdf-file";
import { customsGaps } from "@/lib/customs";
import * as fx from "../scripts/pdf/bol-fixtures.ts";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";

// Rendering a run of BOLs, fitted one by one, outlasts vitest's 5 s on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

/**
 * The BOL PDFs (components/despatch/pdf/): a blind one names nothing of R&L Packaging's, a short
 * one is one page, a long one runs over numbered pages, and a draft is always one page.
 */

beforeAll(() => {
  registerNodePdfFonts();
});

/** A PDF's text page by page, its metadata, as a reader would get them. */
const read = async (blob: Blob) => {
  const pdf = await getDocumentProxy(new Uint8Array(await blob.arrayBuffer()));
  const { text } = await extractText(pdf, { mergePages: false });
  const { info } = await getMeta(pdf);
  return { pages: text.map((t) => t.replace(/\s+/g, " ").trim()), info };
};

const bols = async (despatches: ReadonlyArray<DespatchDetail>) => {
  const file = await bolPdfFile(despatches, fx.company);
  if (file === null) throw new Error("Nothing to print");
  return { ...file, ...(await read(file.blob)) };
};

/** Anything that would tell the consignee who made the goods. */
const OURS = /R\s*&\s*L|RL\s*Packaging|rlpackaging|RL One/i;

describe("a blind BOL", () => {
  it.each([
    ["one page", [fx.blindBol]],
    ["over pages", [fx.longBlindBol]],
    ["in a run with a BOL that isn't blind", [fx.blindBol, fx.minimalBol]],
  ] as const)("names nothing of R&L Packaging's, %s", async (_, despatches) => {
    const { pages, info } = await bols(despatches);
    const blindPages = pages.filter((p) => p.includes("PACKING SLIP"));
    expect(blindPages.length).toBeGreaterThan(0);
    for (const page of blindPages) expect(page).not.toMatch(OURS);
    // Nor does the file: who wrote it, what made it, what it is called.
    for (const field of ["Author", "Creator", "Producer", "Title"] as const) {
      expect(String(info[field] ?? "")).not.toMatch(OURS);
    }
  });

  it("leaves out who pays the freight and what the goods are worth", async () => {
    const { pages } = await bols([fx.blindBol]);
    expect(pages[0]).toContain(fx.blindBol.proNumber);
    expect(pages[0]).toContain(fx.blindBol.orderInstructions[0]?.text);
    expect(pages[0]).not.toContain(fx.blindBol.freightBillTo);
    expect(pages[0]).not.toMatch(/declared value/i);
  });

  it("is saved under a name that says nothing of R&L Packaging", () => {
    const { despatchNo, customerPos, despatchDate } = fx.blindBol;
    expect(bolsTitle([fx.blindBol])).toBe(`Packing slip ${despatchNo}`);
    expect(bolsFileName([fx.blindBol])).toBe(
      `${customerPos.join(", ")} - Packing slip ${despatchNo} - ${despatchDate}`,
    );
    expect(bolsFileName([fx.blindBol])).not.toMatch(OURS);
  });

  it("numbers its pages as a packing slip", async () => {
    const { pages } = await bols([fx.longBlindBol]);
    expect(pages.length).toBeGreaterThan(1);
    pages.forEach((page, i) => {
      expect(page).toContain(`Packing slip ${fx.longBlindBol.despatchNo} · Page ${i + 1} of`);
    });
  });
});

describe("a cross-border BOL", () => {
  it("is followed by its commercial invoice, with blanks for what nobody has set", async () => {
    const { pages, fits } = await bols([{ ...fx.crossBorderBol, invoiceNo: 700123 }]);
    expect(pages).toHaveLength(2);
    // The BOL itself carries no values, and the page after it doesn't change how it is set.
    expect(pages[0]).not.toContain("3,875.50");
    expect(fits[0]?.scale).toBe(1);
    for (const text of [
      "United States",
      "4819.10",
      "2,250.50",
      "$3,875.50 USD",
      "______",
      "Invoice no. 700123",
      "Customer PO",
      "Terms of sale",
      "Importer's tax no.",
    ]) {
      expect(pages[1]).toContain(text);
    }
    expect(customsGaps(fx.crossBorderBol)).toBe(
      `No HS code: ${fx.crossBorderBol.lines[1]?.partNo}. No country of origin: ${fx.crossBorderBol.lines[2]?.partNo}. Set them under Customs on the item. No net weight: set it with Correct BOL.`,
    );
  });

  it("prints each piece's value as the invoice bills it, times the quantity the line's", async () => {
    const { customs } = fx.crossBorderBol;
    if (customs === null) throw new Error("the fixture has no customs invoice");
    const priced = [
      { quantity: 1000, unitValue: 1.05, value: 1050 },
      { quantity: 12_000, unitValue: 0.085255, value: 1023.06 },
      { quantity: 700, unitValue: lotUnitValue(450, 700), value: 450 },
    ];
    const lines = customs.lines.map((l, i) => ({ ...l, ...priced[i] }));
    const { pages } = await bols([{ ...fx.crossBorderBol, customs: { ...customs, lines } }]);
    for (const row of ["1,000 1.050 1,050.00", "12,000 0.085255 1,023.06", "700 0.64286 450.00"]) {
      expect(pages[1]).toContain(row);
    }
  });

  it("prints blind without one, unless someone asks for it", async () => {
    const blind = { ...fx.crossBorderBol, blind: true };
    expect((await bolPdfFile([blind], fx.company))?.pageCount).toBe(1);
    expect((await bolPdfFile([blind], fx.company, true))?.pageCount).toBe(2);
  });
});

describe("a BOL", () => {
  it("says who shipped it, in its text and its file", async () => {
    const { pages, info } = await bols([fx.standardBol]);
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain("Bill of lading · packing slip");
    expect(pages[0]).toContain(fx.company.name);
    expect(info.Author).toBe("RL Packaging");
  });

  it("says a drop-ship is shipped direct, naming neither our truck nor the supplier", async () => {
    const ours = { ...fx.minimalBol, deliveryMethod: "own_truck" as const, haulier: "" };
    expect((await bols([ours])).pages[0]).toContain("Delivery Our truck");
    const { pages } = await bols([{ ...ours, supplierDelivers: true }]);
    expect(pages[0]).toContain("Delivery Shipped direct");
    expect(pages[0]).not.toContain("Our truck");
  });

  it("prints the carrier's details, the orders' instructions and what is to follow", async () => {
    const { pages } = await bols([fx.standardBol]);
    for (const text of [
      fx.standardBol.proNumber,
      "ZZ Freight Payers Inc.",
      "$12,500.00",
      "Tail lift needed.",
      "ZZ-DOCK-8841",
      "1,500 before",
      "750 to follow",
    ]) {
      expect(pages[0]).toContain(text);
    }
  });

  it("has a pallets column that adds up to its total when lines share a pallet", async () => {
    const [first, second] = fx.twoLineBol.lines;
    const { pages } = await bols([
      {
        ...fx.twoLineBol,
        palletCount: null,
        lines: [
          { ...first!, palletCount: null, pallets: [{ palletId: 7, quantity: 1 }] },
          { ...second!, palletCount: null, pallets: [{ palletId: 7, quantity: 1 }] },
        ],
      },
    ]);
    // One pallet: the first line's 1, "Shared" on the second, and 1 under the rule.
    expect(pages[0]).toMatch(/ 1 .* Shared .*Total [\d,.]+ 1 /);
  });

  it("of two lines is one page at full size", async () => {
    const { pageCount, fits } = await bols([fx.twoLineBol]);
    expect(pageCount).toBe(1);
    expect(fits[0]?.scale).toBe(1);
  });

  it("too long for a readable page runs over full-size pages, headed and numbered", async () => {
    const { pages, fits } = await bols([fx.longBol]);
    expect(pages.length).toBeGreaterThan(1);
    expect(fits[0]).toMatchObject({ scale: 1, paged: true });
    pages.forEach((page, i) => {
      expect(page).toContain("CUSTOMER PO");
      expect(page).toContain(`BOL ${fx.longBol.despatchNo} · Page ${i + 1} of ${pages.length}`);
    });
    // The signatures end it, with lines above them and the total.
    const last = pages[pages.length - 1] ?? "";
    expect(last).toMatch(/PO-ZZNW-\d+.*Total.*Received by/i);
  });

  it("starts each of a run on a new page, and leaves a cancelled one out", async () => {
    const { pages, fits } = await bols(fx.batch);
    expect(fits).toHaveLength(fx.batch.length - 1);
    expect(pages).toHaveLength(fits.reduce((n, f) => n + f.fills.length, 0));
    expect(pages.join(" ")).not.toContain(String(fx.cancelledBol.despatchNo));
  });
});

describe("a draft BOL", () => {
  it.each([
    ["short", fx.draftBol],
    ["long", fx.longDraftBol],
  ] as const)("is one page, %s", async (_, draft) => {
    const file = await draftBolPdfFile(draft);
    expect(file.pageCount).toBe(1);
    const { pages } = await read(file.blob);
    expect(pages[0]).toContain("Not a BOL");
    expect(pages[0]).toContain("Picked by");
  });
});
