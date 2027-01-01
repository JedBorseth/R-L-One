import { createRequire } from "node:module";
import { getDocumentProxy } from "unpdf";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { bolPdfFile, draftBolPdfFile } from "@/components/despatch/pdf/bol-pdf-file";
import { invoicePdfFile } from "@/components/invoices/pdf/invoice-pdf-file";
import { acknowledgementPdfFile } from "@/components/orders/pdf/acknowledgement-pdf-file";
import { registerExtraBold } from "@/components/pdf/kit/extrabold";
import { registerPdfItalic } from "@/components/pdf/kit/fonts-italic";
import { printable } from "@/components/pdf/kit/printable";
import {
  balanceListPdfFile,
  machineJobsPdfFile,
  morningPdfFile,
  reportPdfFile,
  stocktakePdfFile,
  workToPdfFile,
} from "@/components/pdf/report/report-pdf-file";
import { jobSheetsPdfFile } from "@/components/production/pdf/production-pdf-files";
import { purchaseOrdersPdfFile } from "@/components/purchasing/pdf/po-pdf-file";
import { lettersPdfFile } from "@/components/quotes/increases/pdf/letter-pdf-file";
import { quotePdfFile } from "@/components/quotes/pdf/quote-pdf-file";
import { tripPdfFile } from "@/components/trips/pdf/trip-pdf-file";
import { fullAck } from "../scripts/pdf/acknowledgement-fixtures.ts";
import * as bols from "../scripts/pdf/bol-fixtures.ts";
import * as invoices from "../scripts/pdf/invoice-fixtures.ts";
import { letterFixtures } from "../scripts/pdf/letter-fixtures.ts";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";
import { poFixtures } from "../scripts/pdf/po-fixtures.ts";
import * as production from "../scripts/pdf/production-fixtures.ts";
import { quoteFixtures } from "../scripts/pdf/quote-fixtures.ts";
import { type ReportFixture, reportFixtures } from "../scripts/pdf/report-fixtures.ts";
import { collectionTrip, shortTrip } from "../scripts/pdf/trip-fixtures.ts";

vi.setConfig({ testTimeout: 60_000 });

/**
 * Text pasted into RL One from a phone or a spreadsheet, on every kind of PDF. A character the
 * fonts lack used to be set in another font, as the wrong letter and over the next line, and
 * cells pasted from Excel ran together.
 */

beforeAll(() => {
  registerNodePdfFonts();
  const src = (file: string) => createRequire(import.meta.url).resolve(file);
  registerPdfItalic(src);
  registerExtraBold(src);
});

const NASTY = "ZZ 📦 R1\tA\t1,000.50 中 ≥ 5 Łódź 👍🏽";

/**
 * `value` with the nasty text after every string that is words, not a code, date or status.
 */
const nasty = <A,>(value: A): A => {
  if (typeof value === "string") {
    return (/[a-z] [a-z]/i.test(value) ? `${value} ${NASTY}` : value) as A;
  }
  if (Array.isArray(value)) return value.map(nasty) as A;
  if (value === null || typeof value !== "object" || value instanceof Map || value instanceof Date)
    return value;
  const copy = Object.create(Object.getPrototypeOf(value)) as Record<string, unknown>;
  for (const [key, field] of Object.entries(value)) copy[key] = nasty(field);
  return copy as A;
};

const report = (fixture: ReportFixture) => {
  switch (fixture.kind) {
    case "report":
      return reportPdfFile(nasty(fixture.print), "12/29/26");
    case "jobs":
      return machineJobsPdfFile(nasty(fixture.print));
    case "work-to":
      return workToPdfFile(nasty(fixture.print));
    case "stocktake":
      return stocktakePdfFile(nasty(fixture.print));
    case "balance":
      return balanceListPdfFile(nasty(fixture.print));
    case "morning":
      return morningPdfFile(nasty(fixture.print));
  }
};
/** One fixture of each kind of report. */
const reports = [...new Map(reportFixtures().map((f) => [f.kind, f])).values()];

type Make = () => Promise<{ readonly blob: Blob } | null>;
const KINDS: ReadonlyArray<readonly [string, Make]> = [
  ["acknowledgement", () => acknowledgementPdfFile([nasty(fullAck)], invoices.company)],
  [
    "invoice",
    () =>
      invoicePdfFile({
        invoices: [nasty(invoices.cadInvoice)],
        company: invoices.company,
        copy: false,
      }),
  ],
  [
    "credit note",
    () =>
      invoicePdfFile({
        invoices: [nasty(invoices.creditNote)],
        company: invoices.company,
        copy: false,
      }),
  ],
  ["BOL", () => bolPdfFile([nasty(bols.standardBol)], bols.company)],
  ["customs papers", () => bolPdfFile([nasty(bols.crossBorderBol)], bols.company)],
  ["draft BOL", () => draftBolPdfFile(nasty(bols.draftBol))],
  ["purchase order", () => purchaseOrdersPdfFile(nasty(poFixtures()[0]!.inputs))],
  ["quote", () => quotePdfFile(nasty(quoteFixtures()[0]!.input))],
  [
    "price increase letter",
    () =>
      lettersPdfFile({
        letters: nasty(letterFixtures()[0]!.letters),
        signedBy: "Zz Signer",
        printedOn: "2026-12-29",
        company: invoices.company,
      }),
  ],
  [
    "job sheet",
    () =>
      jobSheetsPdfFile([
        { sheet: nasty(production.printedBox), flags: production.flagsOf(production.printedBox) },
      ]),
  ],
  ["drop list", () => tripPdfFile({ kind: "drop", sheet: nasty(shortTrip) })],
  ["collection sheet", () => tripPdfFile({ kind: "collection", trip: nasty(collectionTrip) })],
  ...reports.map((f) => [`${f.kind} list`, () => report(f)] as const),
];

/** The text of a PDF, and what it sets in a font that isn't one of the document's own. */
const read = async (blob: Blob) => {
  const pdf = await getDocumentProxy(new Uint8Array(await blob.arrayBuffer()), {
    // Names the fonts.
    fontExtraProperties: true,
  });
  const text: Array<string> = [];
  const foreign: Array<string> = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    await page.getOperatorList();
    for (const item of (await page.getTextContent()).items) {
      if (!("str" in item)) continue;
      text.push(item.str);
      if (item.str.trim() === "") continue;
      const font = page.commonObjs.get(item.fontName) as { readonly name: string };
      if (!/Inter|JetBrains/.test(font.name)) foreign.push(`${font.name}: ${item.str}`);
    }
  }
  return { text: text.join(" ").replace(/\s+/g, " "), foreign };
};

describe("text pasted from a phone or a spreadsheet", () => {
  it.each(KINDS)("prints on the %s", async (_, make) => {
    const file = await make();
    const { text, foreign } = await read(file!.blob);
    // Set in the document's own fonts only: a character from another one overprints.
    expect(foreign).toEqual([]);
    expect(text).toContain("R1 A 1,000.50");
    expect(text).toContain("Lódz");
  });
});

describe("printable", () => {
  it.each([
    ["Row1\tA\t1,000.50", "Row1 A 1,000.50"],
    ["one\r\ntwo\rthree", "one\ntwo\nthree"],
    ["📦 Fragile", "Fragile"],
    ["Fragile 📦 stack 👨‍👩‍👧 two high", "Fragile stack two high"],
    ["Łódź Ñandú café", "Lódz Ñandú café"],
    ["ø 5 ≤ 6 → bin", "ø 5 <= 6 -> bin"],
    ["12″ × 10′ – ½ © ™", "12″ × 10′ – ½ © ™"],
    ["zero\u200bwidth\u0000", "zerowidth"],
    ["中", "?"],
    ["", ""],
  ])("writes %j as %j", (typed, prints) => {
    expect(printable(typed)).toBe(prints);
  });
});
