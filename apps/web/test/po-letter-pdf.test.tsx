import { PurchaseOrder, PurchaseOrderLine } from "@rl-one/domain";
import { extractText, getDocumentProxy } from "unpdf";
import { beforeAll, describe, expect, it } from "vitest";
import { purchaseOrdersPdfFile } from "@/components/purchasing/pdf/po-pdf-file";
import { MIN_SCALE as PO_MIN_SCALE } from "@/components/purchasing/pdf/po-pdf-fit";
import { formatUnitPrice, unitQuantity } from "@/components/purchasing/po-wording";
import { lettersPdfFile } from "@/components/quotes/increases/pdf/letter-pdf-file";
import { MIN_SCALE as LETTER_MIN_SCALE } from "@/components/quotes/increases/pdf/letter-pdf-fit";
import { purchaseUnit } from "@/lib/units";
import { company } from "../scripts/pdf/invoice-fixtures.ts";
import { letterFixtures } from "../scripts/pdf/letter-fixtures.ts";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";
import { poFixtures } from "../scripts/pdf/po-fixtures.ts";

/**
 * The page rule for supplier and customer documents (components/pdf/kit/fit.ts) on purchase
 * orders and price increase letters: one page while it stays readable, else full size over
 * well-filled pages, and each document of a batch on pages of its own.
 */

beforeAll(() => {
  registerNodePdfFonts();
});

const po = (name: string) => {
  const fixture = poFixtures().find((f) => f.name === name);
  if (!fixture) throw new Error(`No PO fixture ${name}`);
  return purchaseOrdersPdfFile(fixture.inputs);
};

const letters = (name: string) => {
  const fixture = letterFixtures().find((f) => f.name === name);
  if (!fixture) throw new Error(`No letter fixture ${name}`);
  return lettersPdfFile({
    letters: fixture.letters,
    signedBy: "ZZ Signer",
    printedOn: "2026-12-29",
    company,
  });
};

/** Each fit renders the document several times: seconds, not milliseconds. */
const SLOW = 30_000;

const wellFilled = (fills: ReadonlyArray<number>) =>
  fills.slice(0, -1).every((f) => f >= 2 / 3 && f <= 1);

describe("the purchase order's page rule", () => {
  it(
    "keeps a short order on one page, shrunk if it must be",
    async () => {
      const file = await po("09-short-10-lines-very-long-notes");
      expect(file?.pageCount).toBe(1);
      expect(file?.fits[0]?.scale).toBeLessThan(1);
    },
    SLOW,
  );

  it(
    "runs a long board order over well-filled pages at full size",
    async () => {
      const file = await po("06-board-17-lines");
      const fit = file?.fits[0];
      expect(fit?.paged).toBe(true);
      expect(fit?.scale).toBe(1);
      expect(fit?.fills.length).toBeGreaterThan(1);
      expect(wellFilled(fit?.fills ?? [])).toBe(true);
      expect(PO_MIN_SCALE).toBeGreaterThanOrEqual(0.7);
    },
    SLOW,
  );

  it(
    "starts each order of a batch on a new page",
    async () => {
      const file = await po("10-batch-of-three");
      expect(file?.fits).toHaveLength(3);
      expect(file?.pageCount).toBe(file?.fits.reduce((n, f) => n + f.fills.length, 0));
    },
    SLOW,
  );
});

it(
  "prints a purchase order's charges above its total",
  async () => {
    const file = await po("08-sundry-16-lines");
    const pdf = await getDocumentProxy(new Uint8Array(await file!.blob.arrayBuffer()));
    const { text } = await extractText(pdf, { mergePages: true });
    expect(text.replace(/\s+/g, " ")).toMatch(
      /ZZ tariff \$120\.00.*ZZ freight \$85\.50.*Total \(CAD\)/,
    );
  },
  SLOW,
);

const textOf = async (name: string) => {
  const file = await po(name);
  const pdf = await getDocumentProxy(new Uint8Array(await file!.blob.arrayBuffer()));
  const { text } = await extractText(pdf, { mergePages: true });
  return text.replace(/\s+/g, " ");
};

it(
  "prints the customer's PO only when the supplier delivers to the customer",
  async () => {
    const direct = await textOf("02-board-direct-to-customer-usd");
    expect(direct).toContain("Their PO: ZZ-PO-4471");
    expect(direct).toContain("Prices are before tax.");
    const ours = await textOf("08-sundry-16-lines");
    expect(ours).not.toContain("Their PO");
    // Units in words, never the code.
    expect(ours).toMatch(/\d pcs /);
    expect(ours).not.toMatch(/\bEAC?\b/);
  },
  SLOW,
);

it(
  "never prints a line nobody priced at $0.00, and says the total leaves it out",
  async () => {
    const [input] = poFixtures().find((f) => f.name === "08-sundry-16-lines")!.inputs;
    const print = async (unpriced: ReadonlyArray<number>) => {
      const lines = input!.order.lines.map((l) =>
        unpriced.includes(l.lineNo) ? new PurchaseOrderLine({ ...l, price: 0, value: 0 }) : l,
      );
      const all = lines.every((l) => l.price === 0);
      const order = new PurchaseOrder({
        ...input!.order,
        lines,
        charges: all ? [] : input!.order.charges,
        totalValue: all ? 0 : input!.order.totalValue,
      });
      const file = await purchaseOrdersPdfFile([{ ...input!, order }]);
      const pdf = await getDocumentProxy(new Uint8Array(await file!.blob.arrayBuffer()));
      const { text } = await extractText(pdf, { mergePages: true });
      return text.replace(/\s+/g, " ");
    };

    const some = await print([2, 5]);
    expect(some.match(/Price to be confirmed/g)).toHaveLength(2);
    expect(some).toContain(
      "The total excludes lines 2, 5, whose prices are to be confirmed. Prices are before tax.",
    );
    expect(some).not.toMatch(/\$0\.00/);

    // With nothing priced there is no total to give.
    const none = await print(input!.order.lines.map((l) => l.lineNo));
    expect(none).toContain("Total (CAD) To be confirmed");
    expect(none).not.toMatch(/\$0\.00/);
  },
  SLOW,
);

it("prints a unit price as it was entered, so it comes to the line's value", () => {
  expect(formatUnitPrice(61.255)).toBe("$61.255");
  expect(formatUnitPrice(0.0425, "USD")).toMatch(/^USD\s0\.0425$/);
  expect(formatUnitPrice(1200)).toBe("$1,200.00");
  // A price each has 3 decimals, and keeps a fourth it was entered with.
  expect(formatUnitPrice(1.05, "CAD", true)).toBe("$1.050");
  expect(formatUnitPrice(0.0425, "CAD", true)).toBe("$0.0425");
  expect(unitQuantity(12, "CAS")).toBe("12 cases");
  expect(unitQuantity(1, "ROL")).toBe("1 roll");
  expect(unitQuantity(5, "TNE")).toBe("5 tonnes");
  // A price per 10,000 is for pieces, and so is the quantity: on screen as on paper.
  expect(unitQuantity(5000, "TTH")).toBe("5,000 pcs");
  expect(purchaseUnit({ unitCode: "TTH", priceBasis: "per_unit" })).toBe("pcs");
  expect(purchaseUnit({ unitCode: "TNE", priceBasis: "per_unit" })).toBe("tonnes");
});

describe("the price increase letter's page rule", () => {
  it(
    "shrinks a letter a little too long for one page onto one, readably",
    async () => {
      const file = await letters("medium-cad");
      expect(file?.pageCount).toBe(1);
      expect(file?.fits[0]?.scale).toBeLessThanOrEqual(1);
      expect(file?.fits[0]?.scale).toBeGreaterThanOrEqual(LETTER_MIN_SCALE);
    },
    SLOW,
  );

  it(
    "runs a long letter over well-filled pages",
    async () => {
      const long = await letters("long-usd");
      expect(long?.pageCount).toBeGreaterThan(1);
      expect(wellFilled(long?.fits[0]?.fills ?? [])).toBe(true);
    },
    SLOW,
  );

  it(
    "starts each letter of a run on a new page",
    async () => {
      const run = await letters("run-of-five");
      expect(run?.fits).toHaveLength(5);
      expect(run?.pageCount).toBe(run?.fits.reduce((n, f) => n + f.fills.length, 0));
    },
    SLOW,
  );
});
