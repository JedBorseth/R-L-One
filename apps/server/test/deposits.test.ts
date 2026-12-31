import { expect, layer } from "@effect/vitest";
import { DespatchRpcs, depositsOff, FinanceRpcs, InvoiceRpcs, IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { FinanceHandlers } from "../src/finance/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * What was billed before the goods shipped: deposits, which an order's invoices take off
 * (docs/departures.md, "Deposits"), and goods billed ahead that never ship.
 */

/** A ZZ customer charged 5%: an invoice is issued only with a tax code. */
const taxed = Effect.gen(function* () {
  const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
  return yield* fixtures.customer(zz("C"), { taxCode });
});

const day = Schema.decodeUnknownSync(IsoDate);

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** An order for 1,000 boxes at 2.00, taxed 5%, with the stock to ship them. */
const order = (of: { readonly customerCode?: string } = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = of.customerCode ?? (yield* taxed);
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, 'ZZ-PO-1')
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', 1000, 2, 1, '2026-12-01')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: 1000,
      unitCost: 1,
      reference: "test stock",
    });
    return { customerCode, orderNo, lineId: line!.id };
  }).pipe(Effect.orDie);

type Order = Effect.Success<ReturnType<typeof order>>;

/** Ships `quantity` of the order's line and gives the invoice it raised. */
const ship = (o: Order, quantity: number, completeLine = false) =>
  Effect.gen(function* () {
    const despatches = yield* RpcTest.makeClient(DespatchRpcs);
    const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
    const { despatchNo, invoiceNo } = yield* despatches.createDespatch({
      customerCode: o.customerCode,
      lines: [{ salesOrderLineId: o.lineId, quantity, completeLine }],
    });
    return { despatchNo, invoice: yield* invoices.getInvoice({ invoiceNo: invoiceNo! }) };
  });

/** Ships goods all billed ahead, so the shipment has no invoice. */
const shipBilledAhead = (o: Order, quantity: number, completeLine = false) =>
  Effect.gen(function* () {
    const despatches = yield* RpcTest.makeClient(DespatchRpcs);
    const { invoiceNo } = yield* despatches.createDespatch({
      customerCode: o.customerCode,
      lines: [{ salesOrderLineId: o.lineId, quantity, completeLine }],
    });
    expect(invoiceNo).toBeNull();
  });

/** What the list of goods and deposits billed for nothing says of one order. */
const notShipped = (orderNo: number) =>
  Effect.gen(function* () {
    const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
    return (yield* invoices.listBilledNotShipped()).filter((row) => row.orderNo === orderNo);
  });

layer(testLayer(Layer.mergeAll(DespatchHandlers, FinanceHandlers, InvoiceHandlers)))(
  "deposits",
  (it) => {
    it.effect("takes a deposit off the invoices of its order until it is used up", () =>
      Effect.gen(function* () {
        const despatches = yield* RpcTest.makeClient(DespatchRpcs);
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const o = yield* order();
        const deposit = yield* invoices.createDeposit({
          salesOrderNo: o.orderNo,
          of: { percent: 30 },
        });
        expect(deposit).toMatchObject({
          type: "manual_invoice",
          goodsTotal: 600,
          taxTotal: 30,
          depositOrderNo: o.orderNo,
          deposit: { used: 0, left: 600 },
        });
        expect(yield* invoices.orderDeposits({ salesOrderNo: o.orderNo })).toMatchObject({
          orderValue: 2000,
          mostDeposit: 1400,
        });
        const over = yield* invoices
          .createDeposit({ salesOrderNo: o.orderNo, of: { amount: 1400.01 } })
          .pipe(Effect.flip);
        expect(over._tag).toBe("ValidationFailed");
        // All of its invoice comes off later ones, so a forgotten charge goes on another.
        const charged = yield* invoices
          .updatePendingInvoice({
            invoiceNo: deposit.invoiceNo,
            addLines: [{ description: "ZZ rush", quantity: 1, price: 50 }],
          })
          .pipe(Effect.flip);
        expect(charged._tag).toBe("InvalidState");

        // The new invoice form works out what comes off by the same rule (`depositsOff`).
        const { deposits: left } = yield* invoices.orderDeposits({ salesOrderNo: o.orderNo });
        expect(left).toMatchObject([{ status: "pending", left: 600, leftTax: 30 }]);
        expect(
          depositsOff([{ goods: 60_000, tax: 3000 }], { goods: 40_000, tax: 2000 }),
        ).toMatchObject([{ goods: 40_000, tax: 2000 }]);
        expect(depositsOff([{ goods: 60_000, tax: 3000 }], { goods: 0, tax: 0 })).toEqual([]);

        // 200 boxes come to less than the deposit: nothing to pay, and 200.00 of it left.
        const first = yield* ship(o, 200);
        expect(first.invoice).toMatchObject({ goodsTotal: 0, taxTotal: 0, total: 0 });
        expect(first.invoice.lines).toMatchObject([
          { goodsValue: 400, taxValue: 20 },
          { goodsValue: -400, taxValue: -20, depositInvoiceNo: deposit.invoiceNo },
        ]);
        // It takes off a deposit nobody has issued, until that is.
        expect(first.invoice.depositsNotIssued).toEqual([deposit.invoiceNo]);
        expect(deposit.depositsNotIssued).toEqual([]);
        const second = yield* ship(o, 500);
        expect(second.invoice).toMatchObject({ goodsTotal: 800, taxTotal: 40 });
        const third = yield* ship(o, 300);
        expect(third.invoice).toMatchObject({ goodsTotal: 600, taxTotal: 30 });
        expect(yield* invoices.getInvoice({ invoiceNo: deposit.invoiceNo })).toMatchObject({
          deposit: {
            used: 600,
            usedTax: 30,
            left: 0,
            usedOn: [first.invoice.invoiceNo, second.invoice.invoiceNo],
          },
        });

        // In use, so it can't be voided, nor credited on top of what the invoices took off.
        const voided = yield* invoices
          .voidInvoice({ invoiceNo: deposit.invoiceNo, reason: "ZZ" })
          .pipe(Effect.flip);
        expect(voided._tag).toBe("InvalidState");
        yield* invoices.issueInvoices({
          invoiceNos: [deposit.invoiceNo, second.invoice.invoiceNo],
        });
        expect(
          (yield* invoices.getInvoice({ invoiceNo: first.invoice.invoiceNo })).depositsNotIssued,
        ).toEqual([]);
        const used = yield* invoices
          .createCreditNote({
            invoiceNo: deposit.invoiceNo,
            narrative: "ZZ",
            lines: [{ invoiceLineId: deposit.lines[0]!.id, quantity: 1 }],
          })
          .pipe(Effect.flip);
        expect(used._tag).toBe("ValidationFailed");
        const deduction = yield* invoices
          .createCreditNote({
            invoiceNo: second.invoice.invoiceNo,
            narrative: "ZZ",
            lines: [{ invoiceLineId: second.invoice.lines[1]!.id, quantity: 1 }],
          })
          .pipe(Effect.flip);
        expect(deduction._tag).toBe("ValidationFailed");

        // A cancelled shipment gives its share back, for the next one.
        yield* despatches.cancelDespatch({ despatchNo: first.despatchNo, reason: "ZZ test" });
        expect((yield* invoices.getInvoice({ invoiceNo: deposit.invoiceNo })).deposit?.left).toBe(
          400,
        );
        expect((yield* ship(o, 200)).invoice.goodsTotal).toBe(0);
      }),
    );

    // Rolled back: the accounts are company-wide.
    it.effect("goes to the account Setup gives deposits, and comes off the same one", () =>
      rolledBack(
        Effect.gen(function* () {
          const finance = yield* RpcTest.makeClient(FinanceRpcs);
          const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
          const sql = yield* SqlClient.SqlClient;
          yield* sql`
          UPDATE reference_codes SET attributes = attributes - 'isDefault'
          WHERE kind = 'income_account' AND attributes ? 'isDefault'
        `.pipe(Effect.orDie);
          const sales = yield* fixtures.referenceCode("income_account", zz("IA"), {
            isDefault: true,
          });
          const owed = yield* fixtures.referenceCode("income_account", zz("IA"));
          const o = yield* order();
          const deposit = () =>
            invoices
              .createDeposit({ salesOrderNo: o.orderNo, of: { amount: 100 } })
              .pipe(Effect.map((i) => i.lines[0]!.incomeAccount));
          // Until accounting says otherwise, the default.
          expect(yield* deposit()).toBe(sales);
          const rules = yield* finance.setIncomeAccountRule({
            appliesTo: "deposits",
            incomeAccount: owed,
          });
          expect(rules.find((r) => r.appliesTo === "deposits")?.incomeAccount).toBe(owed);
          expect(yield* deposit()).toBe(owed);
          // Each comes off the account it went to, though Setup has changed since.
          yield* finance.setIncomeAccountRule({ appliesTo: "deposits", incomeAccount: null });
          const { invoice } = yield* ship(o, 1000);
          expect(invoice.lines.map((l) => [l.goodsValue, l.incomeAccount])).toEqual([
            [2000, sales],
            [-100, sales],
            [-100, owed],
          ]);
        }),
      ),
    );

    it.effect("works the deduction out again when the prices of a pending invoice change", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const o = yield* order();
        const deposit = yield* invoices.createDeposit({
          salesOrderNo: o.orderNo,
          of: { amount: 500 },
        });
        const { invoice } = yield* ship(o, 200);
        const [goods, deduction] = invoice.lines;
        expect(invoice.goodsTotal).toBe(0);
        const dearer = yield* invoices.updatePendingInvoice({
          invoiceNo: invoice.invoiceNo,
          lines: [{ invoiceLineId: goods!.id, price: 3 }],
        });
        expect(dearer).toMatchObject({ goodsTotal: 100, taxTotal: 5 });
        expect((yield* invoices.getInvoice({ invoiceNo: deposit.invoiceNo })).deposit?.left).toBe(
          0,
        );
        const typed = yield* invoices
          .updatePendingInvoice({
            invoiceNo: invoice.invoiceNo,
            lines: [{ invoiceLineId: dearer.lines[1]?.id ?? deduction!.id, price: 0 }],
          })
          .pipe(Effect.flip);
        expect(typed._tag).toBe("ValidationFailed");
      }),
    );

    it.effect("carries what is left to another order of the customer, or credits it", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const o = yield* order();
        const next = yield* order({ customerCode: o.customerCode });
        const theirs = yield* order();
        const deposit = yield* invoices.createDeposit({
          salesOrderNo: o.orderNo,
          of: { amount: 1000 },
        });
        yield* invoices.issueInvoices({ invoiceNos: [deposit.invoiceNo] });
        // Shipped short and closed: 600.00 of the deposit is for goods that never ship.
        yield* ship(o, 200, true);
        expect(yield* notShipped(o.orderNo)).toMatchObject([
          { kind: "deposit", invoiceNo: deposit.invoiceNo, goodsValue: 600 },
        ]);

        const foreign = yield* invoices
          .moveDeposit({ invoiceNo: deposit.invoiceNo, salesOrderNo: theirs.orderNo })
          .pipe(Effect.flip);
        expect(foreign._tag).toBe("ValidationFailed");
        yield* invoices.moveDeposit({
          invoiceNo: deposit.invoiceNo,
          salesOrderNo: next.orderNo,
        });
        expect(yield* notShipped(o.orderNo)).toEqual([]);
        // 100.00 of the 200.00 billed, and the rest of the deposit once that order closes too.
        expect((yield* ship(next, 100, true)).invoice.goodsTotal).toBe(0);
        expect(yield* notShipped(next.orderNo)).toMatchObject([{ goodsValue: 400 }]);

        const credit = yield* invoices.createCreditNote({
          invoiceNo: deposit.invoiceNo,
          narrative: "ZZ deposit left over",
          lines: [{ invoiceLineId: deposit.lines[0]!.id, quantity: 1 }],
        });
        expect(credit).toMatchObject({ goodsTotal: 400, taxTotal: 20, goodsBack: null });
        expect(yield* notShipped(next.orderNo)).toEqual([]);
      }),
    );
  },
);

layer(testLayer(Layer.mergeAll(DespatchHandlers, InvoiceHandlers)))(
  "goods billed ahead and shipped short",
  (it) => {
    it.effect("lists what will not ship against the latest invoice, until it is credited", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const o = yield* order();
        const bill = (quantity: number) =>
          invoices.createManualInvoice({
            customerCode: o.customerCode,
            salesOrderNo: o.orderNo,
            lines: [{ description: "", quantity, salesOrderLineId: o.lineId }],
          });
        const early = yield* bill(300);
        const late = yield* bill(200);
        yield* shipBilledAhead(o, 100);
        // The rest of the order may still ship it.
        expect(yield* notShipped(o.orderNo)).toEqual([]);

        yield* shipBilledAhead(o, 50, true);
        // 500 billed, 150 shipped: 200 off the later invoice and 150 off the earlier.
        const rows = yield* notShipped(o.orderNo);
        expect(rows).toHaveLength(2);
        expect(rows).toMatchObject([
          { kind: "goods", invoiceNo: early.invoiceNo, quantity: 150, goodsValue: 300 },
          { kind: "goods", invoiceNo: late.invoiceNo, quantity: 200, goodsValue: 400 },
        ]);

        yield* invoices.issueInvoices({ invoiceNos: [early.invoiceNo, late.invoiceNo] });
        for (const row of rows) {
          yield* invoices.createCreditNote({
            invoiceNo: row.invoiceNo,
            narrative: "ZZ not shipped",
            lines: [{ invoiceLineId: row.invoiceLineId, quantity: row.quantity! }],
          });
        }
        expect(yield* notShipped(o.orderNo)).toEqual([]);
      }),
    );
  },
);

layer(testLayer(Layer.mergeAll(DespatchHandlers, FinanceHandlers, InvoiceHandlers)))(
  "crediting and sending invoices",
  (it) => {
    it.effect("asks what became of goods credited, and scraps them without moving stock", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const { invoice } = yield* ship(yield* order(), 100);
        yield* invoices.issueInvoices({ invoiceNos: [invoice.invoiceNo] });
        const credit = {
          invoiceNo: invoice.invoiceNo,
          narrative: "ZZ crushed",
          lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 10 }],
        };
        const unanswered = yield* invoices.createCreditNote(credit).pipe(Effect.flip);
        expect(unanswered).toMatchObject({
          _tag: "ValidationFailed",
          message: expect.stringContaining("what became of the goods"),
        });
        const scrapped = yield* invoices.createCreditNote({ ...credit, goodsBack: "scrapped" });
        expect(scrapped).toMatchObject({ goodsBack: "scrapped", goodsTotal: 20 });
        expect(scrapped.lines[0]!.pallets).toEqual([]);
      }),
    );

    it.effect("credits a percentage to the cent, up to what is left, and keeps the quantity", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const customerCode = yield* taxed;
        const invoice = yield* invoices.createManualInvoice({
          customerCode,
          lines: [
            { description: "ZZ trays", quantity: 3, price: 3.33 },
            { description: "ZZ plates", quantity: 1, price: 50 },
          ],
        });
        yield* invoices.issueInvoices({ invoiceNos: [invoice.invoiceNo] });
        const [trays, plates] = invoice.lines;
        const by = (percent: number) =>
          invoices.createCreditNote({
            invoiceNo: invoice.invoiceNo,
            narrative: "ZZ allowance",
            lines: [
              { invoiceLineId: trays!.id, percent },
              { invoiceLineId: plates!.id, percent },
            ],
          });
        // 12.5% of 9.99 and of 50.00; 5% of the 7.50 is 0.38.
        const credit = yield* by(12.5);
        expect(credit.lines).toMatchObject([
          { goodsValue: 1.25, taxValue: 0.06, priceCredit: true },
          { goodsValue: 6.25, taxValue: 0.32, priceCredit: true },
        ]);
        expect(credit.goodsBack).toBeNull();
        // The whole of both lines' quantity is still there to credit, for the value left.
        const rest = yield* invoices.createCreditNote({
          invoiceNo: invoice.invoiceNo,
          narrative: "ZZ the rest",
          lines: [
            { invoiceLineId: trays!.id, quantity: 3 },
            { invoiceLineId: plates!.id, quantity: 1 },
          ],
        });
        expect(credit.total! + rest.total!).toBeCloseTo(invoice.total!, 2);
        expect((yield* by(1).pipe(Effect.flip))._tag).toBe("ValidationFailed");
      }),
    );

    it.effect("dates no credit before the invoice it credits", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const invoice = yield* invoices.createManualInvoice({
          customerCode: yield* taxed,
          invoiceDate: day("2026-11-10"),
          lines: [{ description: "ZZ tooling", quantity: 2, price: 50 }],
        });
        yield* invoices.issueInvoices({ invoiceNos: [invoice.invoiceNo] });
        const credit = (creditDate: string) =>
          invoices.createCreditNote({
            invoiceNo: invoice.invoiceNo,
            narrative: "ZZ allowance",
            creditDate: day(creditDate),
            lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 1 }],
          });
        expect(yield* credit("2026-11-09").pipe(Effect.flip)).toMatchObject({
          _tag: "ValidationFailed",
          message: expect.stringContaining("11/10/26"),
        });
        expect((yield* credit("2026-11-10")).invoiceDate).toBe("2026-11-10");
        // Nor can the invoice move past a credit it already has.
        const moved = yield* finance
          .amendIssuedInvoice({
            invoiceNo: invoice.invoiceNo,
            reason: "ZZ later",
            invoiceDate: day("2026-11-20"),
          })
          .pipe(Effect.flip);
        expect(moved._tag).toBe("ValidationFailed");
      }),
    );

    it.effect("keeps the tax an invoice was issued with until an amendment changes its money", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const invoice = yield* invoices.createManualInvoice({
          customerCode: yield* taxed,
          lines: [
            { description: "ZZ boxes", quantity: 1, price: 10.3 },
            { description: "ZZ trays", quantity: 1, price: 10.3 },
          ],
        });
        // 5% of 20.60, where each line alone would round to 0.52.
        expect(invoice.taxTotal).toBe(1.03);
        yield* invoices.issueInvoices({ invoiceNos: [invoice.invoiceNo] });
        // As one was issued when each line's tax was rounded by itself.
        yield* sql`
          UPDATE invoice_lines SET tax_value = 0.52
          WHERE invoice_id = (SELECT id FROM invoices WHERE invoice_no = ${invoice.invoiceNo})
        `;
        yield* sql`
          UPDATE invoices SET tax_total = 1.04, total = 21.64
          WHERE invoice_no = ${invoice.invoiceNo}
        `;
        const amend = (change: { customerPo: string } | { price: number }) =>
          finance.amendIssuedInvoice({
            invoiceNo: invoice.invoiceNo,
            reason: "ZZ correction",
            ...("price" in change
              ? { lines: [{ invoiceLineId: invoice.lines[0]!.id, price: change.price }] }
              : change),
          });
        expect(yield* amend({ customerPo: "ZZ-PO-9" })).toMatchObject({
          taxTotal: 1.04,
          total: 21.64,
        });
        expect(yield* amend({ price: 10.5 })).toMatchObject({ taxTotal: 1.04, total: 21.84 });
        expect(yield* amend({ price: 10.3 })).toMatchObject({ taxTotal: 1.03, total: 21.63 });
      }),
    );

    it.effect("records each time an issued invoice was sent, and lists those never sent", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const customerCode = yield* taxed;
        const { invoiceNo } = yield* invoices.createManualInvoice({
          customerCode,
          lines: [{ description: "ZZ tooling", quantity: 1, price: 50 }],
        });
        const early = yield* invoices
          .markInvoicesSent({ invoiceNos: [invoiceNo], method: "email" })
          .pipe(Effect.flip);
        expect(early._tag).toBe("InvalidState");
        yield* invoices.issueInvoices({ invoiceNos: [invoiceNo] });
        const unsent = invoices
          .listInvoices({ customerCode, notSent: true })
          .pipe(Effect.map((rows) => rows.map((r) => r.invoiceNo)));
        expect(yield* unsent).toEqual([invoiceNo]);

        const [sent] = yield* invoices.markInvoicesSent({
          invoiceNos: [invoiceNo],
          method: "email",
          sentTo: "ap@example.com",
          withSignedBol: true,
        });
        expect(sent).toMatchObject({
          notSent: false,
          lastSent: { method: "email", sentTo: "ap@example.com", withSignedBol: true },
        });
        expect(yield* unsent).toEqual([]);
        yield* invoices.markInvoicesSent({ invoiceNos: [invoiceNo], method: "post" });
        const { sends } = yield* invoices.getInvoice({ invoiceNo });
        expect(sends.map((s) => s.method)).toEqual(["post", "email"]);
      }),
    );

    it.effect("links a credit note to the invoice raised in place of the one it credits", () =>
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const customerCode = yield* taxed;
        const bill = (code: string) =>
          invoices.createManualInvoice({
            customerCode: code,
            lines: [{ description: "ZZ tooling", quantity: 1, price: 50 }],
          });
        const wrong = yield* bill(customerCode);
        yield* invoices.issueInvoices({ invoiceNos: [wrong.invoiceNo] });
        const credit = yield* invoices.createCreditNote({
          invoiceNo: wrong.invoiceNo,
          narrative: "ZZ wrong address",
          lines: [{ invoiceLineId: wrong.lines[0]!.id, quantity: 1 }],
        });
        const link = (replacementInvoiceNo: number | null) =>
          invoices.setCreditReplacement({
            creditNoteNo: credit.invoiceNo,
            replacementInvoiceNo,
          });
        const other = yield* bill(yield* taxed);
        for (const no of [wrong.invoiceNo, other.invoiceNo, credit.invoiceNo]) {
          expect((yield* link(no).pipe(Effect.flip))._tag).toBe("ValidationFailed");
        }

        // The wrong customer was billed: said so, the other customer's invoice is the right one.
        const elsewhere = yield* invoices.setCreditReplacement({
          creditNoteNo: credit.invoiceNo,
          replacementInvoiceNo: other.invoiceNo,
          otherCustomer: true,
        });
        expect(elsewhere.replacementInvoiceNo).toBe(other.invoiceNo);

        const right = yield* bill(customerCode);
        expect((yield* link(right.invoiceNo)).replacementInvoiceNo).toBe(right.invoiceNo);
        const replaces = invoices
          .getInvoice({ invoiceNo: right.invoiceNo })
          .pipe(Effect.map((i) => i.replacesCreditNos));
        expect(yield* replaces).toEqual([credit.invoiceNo]);
        yield* link(null);
        expect(yield* replaces).toEqual([]);
      }),
    );
  },
);
