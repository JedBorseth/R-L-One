import { palletEstimate, SupplierRequest } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import {
  cancelledAck,
  fullAck,
  longAck,
  pricesHiddenAck,
  revisedAck,
  unbrokenAck,
  usdNoPoAck,
} from "../scripts/pdf/acknowledgement-fixtures.ts";
import { minimalBol, standardBol } from "../scripts/pdf/bol-fixtures.ts";
import {
  cadInvoice,
  company,
  creditNote,
  usdInvoice,
  voidManual,
} from "../scripts/pdf/invoice-fixtures.ts";
import { letterFixtures } from "../scripts/pdf/letter-fixtures.ts";
import { poFixtures } from "../scripts/pdf/po-fixtures.ts";
import { pickupMessage } from "../src/components/despatch/bol-copy.ts";
import { signOff } from "../src/components/email/sign-off.ts";
import { invoiceEmailText } from "../src/components/invoices/invoice-wording.ts";
import {
  acknowledgementsEmailText,
  acknowledgementText,
} from "../src/components/orders/acknowledgement-wording.ts";
import { orderPoRef, posEmailText } from "../src/components/purchasing/po-wording.ts";
import { requestText } from "../src/components/purchasing/request-item.ts";
import {
  letterEmailText,
  letterText,
  priceText,
} from "../src/components/quotes/increases/letter-wording.ts";
import { amount, formatDate, qty } from "../src/lib/format.ts";

/**
 * Every email body the web app writes, from a made-up record with all its optional parts, against
 * the record (docs/email.md). The quote's is in quote-text.test.ts, the proof of delivery's, which
 * the server writes, in apps/server/test/proof-emails.test.ts.
 */

const SENDER = "ZZ Sam Sender";

/** Nothing in it is a value that was never there, or a label with nothing after it. */
const expectSound = (text: string) => {
  expect(text).not.toMatch(/undefined|NaN|\bnull\b|Invalid Date|\[object/);
  expect(text).not.toMatch(/\(\)|, ,|,\.|\bPO\.|\$(?!\d)/);
  expect(text).not.toMatch(/^-\s*$/m);
  expect(text).not.toMatch(/\n\n\n/);
  // A label ends its line only above what it introduces, straight below or as a numbered list.
  expect(text).not.toMatch(/:\s*(\n\n(?!1\. )|$)/);
};

/** A row of the acknowledgement's table, its columns apart by two spaces or more. */
const cellsOf = (row: string) => row.trim().split(/ {2,}/);

describe("the acknowledgement's email", () => {
  const big = {
    ...fullAck,
    currencyCode: "USD",
    lines: fullAck.lines.map((l, i) => ({
      ...l,
      // 8 pallets at 13.11; 334 at 113.11; a price per 1,000 as long as they get.
      quantity: [1000, 100_000, 1200][i]!,
      price: [3.11, 12_345.67, 950][i]!,
      lineValue: [3110, 1_234_567, 950][i]!,
      palletPrice: [13.11, 113.11, 1113.11][i]!,
      palletQty: [125, 300, 100][i]!,
    })),
    total: 1_239_617,
  };

  it("keeps every quantity, price and amount apart, and whole", () => {
    for (const ack of [fullAck, big, usdNoPoAck, revisedAck, longAck, unbrokenAck]) {
      const text = acknowledgementText(ack);
      expectSound(text);
      const rows = text.split("\n").map(cellsOf);
      for (const l of ack.lines) {
        if (l.orderType === "works_only") continue;
        const row = rows.find(
          (r) => r.includes(qty(l.quantity)) && r.at(-1) === amount(l.lineValue),
        );
        expect(row, `line ${l.lineNo}`).toBeDefined();
        const [price, unit] = [row!.at(-2)!, l.priceUnitText];
        expect(price.endsWith(` ${unit}`)).toBe(true);
        expect(Number(price.slice(0, -unit.length).replaceAll(",", ""))).toBeCloseTo(l.price!, 3);
        const pallets = palletEstimate(l);
        if (pallets === null) continue;
        expect(rows).toContainEqual([
          pallets.total === null ? "Pallets" : "Pallets (estimate)",
          ...(pallets.pallets === null ? [] : [qty(pallets.pallets)]),
          `${amount(pallets.price)} a pallet`,
          ...(pallets.total === null ? [] : [amount(pallets.total)]),
        ]);
      }
      for (const c of ack.charges) {
        expect(rows.map((r) => r.slice(-3))).toContainEqual(
          expect.arrayContaining(["1", amount(c.value), amount(c.value)]),
        );
      }
      expect(rows).toContainEqual([`TOTAL ${ack.currencyCode} (taxes extra)`, amount(ack.total)]);
    }
  });

  it("reads 8 pallets at 13.11 as that, not 813.11", () => {
    expect(acknowledgementText(big)).toMatch(
      /^Pallets \(estimate\) +8 {2,}13\.11 a pallet +104\.88$/m,
    );
  });

  it("says what the total leaves out, asks for a missing PO, and has no unit without a price", () => {
    const text = acknowledgementText(usdNoPoAck);
    expect(text).toContain("Your PO: (please send your PO number)");
    expect(text).toContain("Charges billed with each shipment are not in the total.");
    expect(acknowledgementText(fullAck)).not.toContain("each shipment");
    expect(acknowledgementText(pricesHiddenAck)).not.toMatch(/— (each|per|lot)/);
  });

  it("is sound for a cancelled order, one without its prices, and several at once", () => {
    expectSound(acknowledgementText(cancelledAck));
    expectSound(acknowledgementText(pricesHiddenAck));
    const text = acknowledgementsEmailText([fullAck, usdNoPoAck, cancelledAck], SENDER, company);
    expectSound(text);
    expect(text).toContain("the acknowledgements of 3 orders");
    expect(text).toContain(`- Order ${fullAck.orderNo}, your PO ${fullAck.customerPo}, ship date`);
    expect(text).toContain(`- Order ${usdNoPoAck.orderNo}, please send your PO number, ship date`);
    expect(text).toMatch(new RegExp(`- Order ${cancelledAck.orderNo}, .*, cancelled$`, "m"));
  });

  it("gives the country of a ship-to abroad, as the PDF does", () => {
    expect(acknowledgementText(usdNoPoAck)).toContain("  Bellingham WA 98225\n  US\n");
  });
});

it("names each invoice and credit note, its date, its PO and its signed BOL", () => {
  const one = invoiceEmailText([cadInvoice], [cadInvoice], SENDER, company);
  expectSound(one);
  expect(one).toContain(
    `Attached is invoice ${cadInvoice.invoiceNo}, dated ${formatDate(cadInvoice.invoiceDate)}, for your PO ${cadInvoice.customerPo}.`,
  );
  expect(one).toContain(`The signed BOL ${cadInvoice.despatchNo} follows it`);
  expect(one.endsWith(signOff(SENDER, company))).toBe(true);

  const all = [cadInvoice, usdInvoice, creditNote, voidManual];
  const several = invoiceEmailText(all, [cadInvoice, usdInvoice], SENDER, company);
  expectSound(several);
  for (const i of all) {
    expect(several).toContain(
      `- ${i.type === "credit_note" ? "credit note" : "invoice"} ${i.invoiceNo}, dated ${formatDate(i.invoiceDate)}`,
    );
  }
  expect(several).toContain(
    `The signed BOL follows ${cadInvoice.invoiceNo}, ${usdInvoice.invoiceNo}.`,
  );
  // Before the company's details have loaded.
  expectSound(invoiceEmailText([cadInvoice], [], SENDER, null));
});

it("names each PO as the supplier quotes it, and the files with it", () => {
  for (const { inputs } of poFixtures()) {
    const orders = inputs.map((i) => i.order);
    const text = posEmailText(orders, [{ fileName: "ZZ-CAD.pdf" }], SENDER, company);
    expectSound(text);
    for (const order of orders) expect(text).toContain(orderPoRef(order));
    expect(text).toContain("With it: ZZ-CAD.pdf.");
  }
});

it("gives each price before and after in a price increase letter", () => {
  for (const { letters } of letterFixtures()) {
    for (const letter of letters) {
      expectSound(letterEmailText(letter, SENDER, company));
      const text = letterText(letter, SENDER);
      expectSound(text);
      for (const item of letter.items) {
        expect(text).toContain(` -> ${priceText(item, item.newPrice)} (${letter.currencyCode})`);
      }
    }
  }
});

it("says what is ready for pickup, and where", () => {
  for (const bol of [standardBol, minimalBol]) {
    const text = pickupMessage(bol, company);
    expectSound(text);
    for (const l of bol.lines) expect(text).toContain(`- ${qty(l.quantity)} × `);
    expect(text).toContain(`Please quote BOL ${bol.despatchNo}.`);
    expect(text).toContain("Pick up from:\nRL Packaging\n");
  }
});

it("asks a supplier for each item at each quantity, in words for its units", () => {
  const item = (seq: number, board: unknown) => ({
    seq,
    specNo: null,
    customerCode: null,
    description: `ZZ goods ${seq}`,
    details: null,
    board,
  });
  const ask = (itemSeq: number, seq: number, quantity: number, unitCode: string, per: string) => ({
    seq,
    itemSeq,
    quantity,
    unitCode,
    priceUnitCode: per,
    price: null,
  });
  const request = Schema.decodeUnknownSync(SupplierRequest)({
    requestNo: 12,
    status: "draft",
    supplierCode: "ZZMILL",
    supplierName: "ZZ Mill",
    supplierEmail: "",
    currencyCode: "USD",
    groupNo: 1,
    orders: [],
    specNo: null,
    customerCode: null,
    quoteNo: null,
    quoteReference: null,
    description: "ZZ goods",
    notes: "ZZ by truck",
    replyBy: "2027-02-03",
    items: [
      item(1, { materialId: 1, grade: "ZZ 32 C", width16ths: 768, length16ths: 1536 }),
      item(2, null),
    ],
    breaks: [
      ask(1, 1, 500, "EAC", "MSF"),
      ask(1, 2, 1500, "EAC", "MSF"),
      ask(2, 3, 2000, "EA", "TH"),
    ],
    createdAt: new Date(0),
    createdByName: null,
    sentAt: null,
    sentByName: null,
    sentMethod: null,
    sentTo: "",
    repliedOn: null,
    replyNote: "",
    cancelledAt: null,
  });
  const text = requestText(request, ["ZZ-CAD.pdf"], signOff(SENDER, company));
  expectSound(text);
  expect(text).toContain("   - 500 sheets\n   - 1,500 sheets\n   Please give your price per MSF.");
  expect(text).toContain("   - 2,000\n   Please give your price per thousand.");
  expect(text).toContain("Please reply by 02/03/27.");
});
