import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  PurchaseOrder,
  PurchaseOrderLine,
  type SpecCharge,
  type SpecDetail,
  unitChoice,
  unitCount,
  unitNoun,
  unitPer,
} from "@rl-one/domain";
import { renderToStaticMarkup } from "react-dom/server";
import { extractText, getDocumentProxy } from "unpdf";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { historyText } from "@/components/history/history-sheet";
import { invoiceEmailText } from "@/components/invoices/invoice-wording";
import { invoicePdfFile } from "@/components/invoices/pdf/invoice-pdf-file";
import { acknowledgementText } from "@/components/orders/acknowledgement-wording";
import { acknowledgementPdfFile } from "@/components/orders/pdf/acknowledgement-pdf-file";
import { purchaseOrdersPdfFile } from "@/components/purchasing/pdf/po-pdf-file";
import { SpecCharges, SpecFacts } from "@/components/specs/spec-detail";
import { fullAck } from "../scripts/pdf/acknowledgement-fixtures.ts";
import { cadInvoice, company } from "../scripts/pdf/invoice-fixtures.ts";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";
import { poFixtures } from "../scripts/pdf/po-fixtures.ts";

/**
 * A unit's code (EAC, THO) is never what someone reads: screens, documents and emails say it
 * through `packages/domain/src/UnitWords.ts`.
 */

// PDF renders outlast vitest's 5 s on a slow CI runner.
vi.setConfig({ testTimeout: 60_000 });

// A screen asks who is signed in of its route; here, someone who sees every price.
vi.mock("@/lib/access", () => ({ useAccess: () => ({ can: () => true }) }));

beforeAll(() => {
  registerNodePdfFonts();
});

/** Every code a unit has, in RL One's table or the old system's. MSF is the trade's own word. */
const CODES = [
  ...["EAC", "EA", "HUN", "THO", "TH", "TTH", "HTH", "LOT", "CAS", "ROL", "RL", "PAL", "PLT"],
  ...[
    "FT2",
    "SQF",
    "M2",
    "SQM",
    "SM",
    "MTR",
    "LTR",
    "LBS",
    "KGS",
    "TON",
    "TNE",
    "SH",
    "SET",
    "BDL",
  ],
];
// RL is also who we are: "RL Packaging" heads every document.
const RAW = new RegExp(`\\b(${CODES.join("|")})\\b(?! (Packaging|One))`);

const expectWords = (text: string) => {
  expect(text.length).toBeGreaterThan(0);
  expect(text.match(RAW)?.[0]).toBeUndefined();
};

const textOf = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(element).replace(/<[^>]*>/g, " ");

const pdfText = async (file: { readonly blob: Blob } | null) => {
  const pdf = await getDocumentProxy(new Uint8Array(await file!.blob.arrayBuffer()));
  return (await extractText(pdf, { mergePages: true })).text;
};

describe("a unit in words", () => {
  it("has words for every code", () => {
    for (const code of CODES) {
      for (const text of [unitCount(code), unitCount(code, 1), unitNoun(code)]) expectWords(text);
      expectWords(unitPer(code));
      expectWords(unitChoice(code));
    }
  });

  it("says a price, a quantity and a choice", () => {
    expect(["EAC", "EA", "HUN", "TH", "TNE", "MSF", "LOT"].map(unitPer)).toEqual([
      "each",
      "each",
      "per 100",
      "per 1,000",
      "per tonne",
      "per MSF",
      "for the lot",
    ]);
    expect([unitCount("CAS", 1), unitCount("CAS", 12), unitCount("THO", 1)]).toEqual([
      "case",
      "cases",
      "pc",
    ]);
    expect(["EAC", "THO", "LOT"].map(unitChoice)).toEqual(["Each", "Per 1,000", "For the lot"]);
  });

  it("calls a unit the office added by the name it gave it", () => {
    expect(unitPer({ code: "ZZU", description: "Per ZZ bag" })).toBe("per ZZ bag");
    expect(unitChoice({ code: "ZZU", description: "ZZ bag" })).toBe("Per ZZ bag");
  });
});

describe("no unit code is shown", () => {
  it("on an item's page", () => {
    for (const unit of CODES) {
      const spec = {
        joint: "none",
        closure: "glue",
        handHoles: "none",
        shroud: "none",
        colours: [],
        palletQty: 0,
        palletPrice: null,
        glueFlap16ths: 0,
        boardCombination: null,
        gradeBoardCombination: null,
        stockBoardPartId: null,
        supplierMaterialId: null,
        deliveryAddressId: null,
        contactId: null,
        customerCode: null,
        priceUnitCode: unit,
      } as unknown as SpecDetail;
      expectWords(textOf(<SpecFacts spec={spec} />));
      const charge = { id: 1, description: "ZZ plates", unitCode: unit, price: 5, amounts: [] };
      expectWords(
        textOf(<SpecCharges charges={[charge as unknown as SpecCharge]} customerCode={null} />),
      );
    }
  });

  it("in a record's history", () => {
    for (const code of CODES) expectWords(historyText(code, "price_unit_code"));
  });

  it("on a purchase order", async () => {
    const { inputs } = poFixtures()[0]!;
    const { order } = inputs[0]!;
    const lines = CODES.map(
      (unitCode, i) =>
        new PurchaseOrderLine({
          ...order.lines[0]!,
          id: i + 1,
          lineNo: i + 1,
          priceBasis: "per_unit",
          unitCode,
        }),
    );
    const input = { ...inputs[0]!, order: new PurchaseOrder({ ...order, lines }) };
    const text = await pdfText(await purchaseOrdersPdfFile([input]));
    expectWords(text);
    expect(text).toContain("per tonne");
  });

  it("on an invoice or an acknowledgement, or in their emails", async () => {
    const invoice = {
      ...cadInvoice,
      lines: ["EAC", "THO", "HUN", "LOT"].map((priceUnitCode, i) => ({
        ...cadInvoice.lines[0]!,
        id: i + 1,
        lineNo: i + 1,
        priceUnitCode,
      })),
    } as typeof cadInvoice;
    expectWords(await pdfText(await invoicePdfFile({ invoices: [invoice], company, copy: false })));
    expectWords(invoiceEmailText([invoice], [], "ZZ Sam Sender", company));
    expectWords(await pdfText(await acknowledgementPdfFile([fullAck], company)));
    expectWords(acknowledgementText(fullAck));
  });

  /**
   * Dialogs and whole pages don't render without a browser, so their source is read instead: a
   * unit code put straight into text. An export keeps the code (its column's `value`).
   */
  it("straight into the text of any screen", () => {
    const src = join(import.meta.dirname, "../src");
    const printed = [
      // `${x.unitCode}` in a message or a label.
      /\$\{[^{}()]*[uU]nitCode[^{}()]*\}/,
      // {x.unitCode} between tags, and not a prop's value.
      /(?<![=$])\{[^\s{}()][^{}()]*[uU]nitCode\}/,
      // What a table's column shows.
      /cell: \(\w+\) => \w+\.\w*[uU]nitCode\b/,
      /label: [\w.]*[uU]nitCode\b/,
    ];
    const shown = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .flatMap((file) =>
        readFileSync(join(src, file), "utf8")
          .split("\n")
          .flatMap((line, i) =>
            printed.some((p) => p.test(line)) ? [`${file}:${i + 1} ${line.trim()}`] : [],
          ),
      );
    expect(shown).toEqual([]);
  });
});
