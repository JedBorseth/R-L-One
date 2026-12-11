import { expect, layer } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import { DespatchRpcs, InvoiceRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer, zz } from "./support.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A customer on a 13% tax code. */
const customer = () =>
  Effect.gen(function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    return { customerCode, taxCode };
  });

/** A despatch invoice for 400 boxes at 2.50 each (goods 1000, tax 130). */
const despatchInvoice = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${customerCode})`;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', 400, 2.5, '2026-12-01')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: 400,
      unitCost: 1,
      reference: "test stock",
    });
    const despatch = yield* (yield* RpcTest.makeClient(DespatchRpcs)).createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: line!.id, quantity: 400 }],
    });
    return despatch.despatchNo;
  }).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(DespatchHandlers, InvoiceHandlers)))("invoice RPCs", (it) => {
  it.effect("creates a manual invoice with the customer's tax code by default", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode, taxCode } = yield* customer();
      const zeroRated = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 0 });
      const invoice = yield* client.createManualInvoice({
        customerCode,
        invoiceDate: "2026-12-05" as IsoDate,
        customerPo: "PO-ZZ9",
        lines: [
          { description: "Plates", quantity: 2, price: 150 },
          { description: "Boxes", quantity: 2500, price: 400, priceUnitCode: "THO" },
          { description: "Samples", quantity: 1, price: 30, taxCode: zeroRated },
        ],
      });
      expect(invoice.invoiceNo).toBeGreaterThanOrEqual(700000);
      expect(invoice).toMatchObject({
        type: "manual_invoice",
        status: "awaiting_print",
        invoiceDate: "2026-12-05",
        customerPo: "PO-ZZ9",
        goodsTotal: 1330,
        taxTotal: 169,
        total: 1499,
      });
      expect(invoice.lines.map((l) => [l.goodsValue, l.taxCode, l.taxValue])).toEqual([
        [300, taxCode, 39],
        [1000, taxCode, 130],
        [30, zeroRated, 0],
      ]);

      const unknownUnit = yield* client
        .createManualInvoice({
          customerCode,
          lines: [{ description: "x", quantity: 1, price: 1, priceUnitCode: "NOPE" }],
        })
        .pipe(Effect.flip);
      expect(unknownUnit).toMatchObject({
        _tag: "UnknownReference",
        field: "lines[0].priceUnitCode",
      });

      const listed = yield* client.listInvoices({ customerCode, type: "manual_invoice" });
      expect(listed.map((i) => i.invoiceNo)).toEqual([invoice.invoiceNo]);

      const voided = yield* client.voidInvoice({
        invoiceNo: invoice.invoiceNo,
        reason: "Keyed twice",
      });
      expect(voided.status).toBe("void");
      expect(voided.narrative).toContain("Keyed twice");
    }),
  );

  it.effect("moves invoices to printed and posted all-or-nothing", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* customer();
      const a = yield* despatchInvoice(customerCode);
      const b = yield* despatchInvoice(customerCode);

      const early = yield* client
        .markInvoicesPosted({ invoiceNos: [a], postingRef: "BATCH-ZZ" })
        .pipe(Effect.flip);
      expect(early).toMatchObject({ _tag: "InvalidState", key: String(a) });

      yield* client.markInvoicesPrinted({ invoiceNos: [a] });
      const mixed = yield* client.markInvoicesPrinted({ invoiceNos: [a, b] }).pipe(Effect.flip);
      expect(mixed).toMatchObject({ _tag: "InvalidState", key: String(a) });
      const untouched = yield* client.getInvoice({ invoiceNo: b });
      expect(untouched.status).toBe("awaiting_print");

      const printed = yield* client.markInvoicesPrinted({ invoiceNos: [b] });
      expect(printed[0]!.printedAt).toBeInstanceOf(Date);
      const posted = yield* client.markInvoicesPosted({
        invoiceNos: [a, b],
        postingRef: "BATCH-ZZ",
      });
      expect(posted.map((i) => [i.status, i.postingRef])).toEqual([
        ["posted", "BATCH-ZZ"],
        ["posted", "BATCH-ZZ"],
      ]);

      const voidDespatchInvoice = yield* client
        .voidInvoice({ invoiceNo: a, reason: "no" })
        .pipe(Effect.flip);
      expect(voidDespatchInvoice._tag).toBe("InvalidState");
      const missing = yield* client.markInvoicesPrinted({ invoiceNos: [1] }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("credits what was invoiced, pro rata, and never more", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* customer();
      const invoiceNo = yield* despatchInvoice(customerCode);
      const invoice = yield* client.getInvoice({ invoiceNo });
      const lineId = invoice.lines[0]!.id;

      const unprinted = yield* client
        .createCreditNote({
          invoiceNo,
          narrative: "Damaged",
          lines: [{ invoiceLineId: lineId, quantity: 1 }],
        })
        .pipe(Effect.flip);
      expect(unprinted._tag).toBe("InvalidState");
      yield* client.markInvoicesPrinted({ invoiceNos: [invoiceNo] });

      const credit = yield* client.createCreditNote({
        invoiceNo,
        narrative: "Damaged",
        returnGoods: true,
        lines: [{ invoiceLineId: lineId, quantity: 100 }],
      });
      expect(credit.invoiceNo).toBeGreaterThanOrEqual(900000);
      expect(credit).toMatchObject({
        type: "credit_note",
        creditedInvoiceNo: invoiceNo,
        returnGoods: true,
        goodsTotal: 250,
        taxTotal: 32.5,
        total: 282.5,
      });
      expect(credit.lines[0]!.creditedLineId).toBe(lineId);

      const tooMuch = yield* client
        .createCreditNote({
          invoiceNo,
          narrative: "More",
          lines: [{ invoiceLineId: lineId, quantity: 301 }],
        })
        .pipe(Effect.flip);
      expect(tooMuch._tag).toBe("ValidationFailed");
      const foreignLine = yield* client
        .createCreditNote({ invoiceNo, narrative: "x", lines: [{ invoiceLineId: 1, quantity: 1 }] })
        .pipe(Effect.flip);
      expect(foreignLine._tag).toBe("ValidationFailed");

      // A voided credit note frees its quantity again.
      yield* client.voidInvoice({ invoiceNo: credit.invoiceNo, reason: "Wrong invoice" });
      const rest = yield* client.createCreditNote({
        invoiceNo,
        narrative: "All of it",
        lines: [{ invoiceLineId: lineId, quantity: 400 }],
      });
      expect(rest.total).toBe(1130);

      const withCredits = yield* client.getInvoice({ invoiceNo });
      expect(withCredits.creditNotes.map((c) => [c.invoiceNo, c.status])).toEqual([
        [credit.invoiceNo, "void"],
        [rest.invoiceNo, "awaiting_print"],
      ]);
      const ofCustomer = yield* client.listInvoices({ customerCode, type: "credit_note" });
      expect(ofCustomer.map((c) => c.invoiceNo)).toEqual([rest.invoiceNo, credit.invoiceNo]);

      const creditACredit = yield* client
        .createCreditNote({
          invoiceNo: rest.invoiceNo,
          narrative: "x",
          lines: [{ invoiceLineId: rest.lines[0]!.id, quantity: 1 }],
        })
        .pipe(Effect.flip);
      expect(creditACredit._tag).toBe("InvalidState");
    }),
  );
});
