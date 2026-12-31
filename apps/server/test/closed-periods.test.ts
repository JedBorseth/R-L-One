import { expect, layer } from "@effect/vitest";
import { businessDate, type CustomerCode, type IsoDate, RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { holdNumbers, SEQUENCE_NAMES } from "../src/shared/Sequences.ts";
import { asRoles, fixtures, testLayer, withoutCalendar, zz } from "./support.ts";

/**
 * A closed accounting period's figures never change (docs/finance.md, "A closed period stays as it
 * closed"): every way a sale, a credit, a movement of stock or a supplier's bill could get into
 * one, out of one, or change in one. The calendar is company-wide, so each test runs rolled back.
 */

const today = businessDate();
const monthStart = (back: number) => {
  const [year, month] = today.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(year, month - 1 - back, 1)).toISOString().slice(0, 10) as IsoDate;
};
const plusDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10) as IsoDate;
};
/** Three months ago to nine on; this month is the first open one once `close` has run. */
const YEAR = 5051;
const OPEN = monthStart(0);
/** The 10th of last month: closed. */
const SHUT = plusDays(monthStart(1), 9);

const makeClient = RpcTest.makeClient(RlOneRpcs);

/**
 * `withoutCalendar`, holding every number from the start: making the calendar puts a period on
 * invoices other files saved, and one of them saving another meanwhile could otherwise deadlock.
 */
const alone = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  withoutCalendar(
    Effect.gen(function* () {
      yield* holdNumbers(yield* SqlClient.SqlClient, ...SEQUENCE_NAMES);
      return yield* effect;
    }),
  );

/** Makes the calendar with the three months before this one closed. */
const close = Effect.gen(function* () {
  const client = yield* makeClient;
  return yield* client.createAccountingYear({
    yearNo: YEAR,
    structure: "months",
    beginsOn: monthStart(3),
    firstOpenPeriodNo: 4,
    closes: 3,
  });
});

/**
 * What the closed months come to: sales and their tax, purchases and theirs, and stock. Only of
 * this test's own customers, suppliers and parts (made at its transaction's `now()`): other files
 * save theirs meanwhile.
 */
const figures = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql`
    WITH mine AS (SELECT i.* FROM invoices i JOIN customers c ON c.code = i.customer_code
                  WHERE c.created_at = now()),
         bills AS (SELECT pi.* FROM purchase_invoices pi JOIN suppliers s ON s.code = pi.supplier_code
                   WHERE s.created_at = now() AND pi.accounting_date < ${OPEN}::date)
    SELECT (SELECT coalesce(sum(CASE WHEN type = 'credit_note' THEN -total ELSE total END), 0)
            FROM mine WHERE status IN ('issued', 'posted') AND invoice_date < ${OPEN}::date)
             ::float8 AS sales,
           (SELECT coalesce(sum(CASE WHEN type = 'credit_note' THEN -tax_total ELSE tax_total END),
                            0)
            FROM mine WHERE status IN ('issued', 'posted') AND invoice_date < ${OPEN}::date)
             ::float8 AS tax,
           (SELECT coalesce(sum(il.value), 0) FROM purchase_invoice_lines il
            JOIN bills ON bills.id = il.invoice_id)::float8 AS purchases,
           (SELECT coalesce(sum(t.tax_value), 0) FROM purchase_invoice_taxes t
            JOIN bills ON bills.id = t.invoice_id)::float8 AS "purchaseTax",
           (SELECT coalesce(sum(quantity_delta * unit_cost), 0) FROM stock_movements sm
            JOIN parts p ON p.id = sm.part_id
            WHERE p.created_at = now() AND sm.moved_on < ${OPEN}::date)::float8 AS stock
  `.pipe(Effect.orDie);
  return row;
});

/** The call is refused, naming the closed period, and nothing in the closed months moved. */
const refusedAsClosed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const before = yield* figures;
    const error = yield* effect.pipe(Effect.flip);
    expect(error).toMatchObject({ _tag: "InvalidState" });
    expect((error as { message: string }).message).toContain("closed accounting period");
    expect(yield* figures).toEqual(before);
  });

const newCustomer = Effect.gen(function* () {
  const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
  return (yield* fixtures.customer(zz("C"), { taxCode })) as CustomerCode;
});

/** An order line for 100 boxes at 2.00, with 100 in stock at 1.00. */
const readyLine = (customerCode: CustomerCode) =>
  Effect.gen(function* () {
    const client = yield* makeClient;
    const { specNo, specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const { order, line } = yield* client.createOrderFromSpec({
      specNo,
      quantity: 100,
      price: 2,
      dueOn: plusDays(today, 30),
    });
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: 100,
      unitCost: 1,
      reference: "test stock",
      movedOn: SHUT,
    });
    return { partId, orderNo: order.orderNo, lineId: line.id };
  });

layer(testLayer(RpcHandlers), { timeout: 60_000 })("a closed accounting period", (it) => {
  it.effect("closes no period when the first calendar is made, unless told which", () =>
    alone(
      Effect.gen(function* () {
        const client = yield* makeClient;
        const year = { yearNo: YEAR, structure: "months" as const, beginsOn: monthStart(3) };
        // Asked to close three without agreeing to three: refused, naming them.
        const unsaid = yield* client
          .createAccountingYear({ ...year, firstOpenPeriodNo: 4 })
          .pipe(Effect.flip);
        expect(unsaid).toMatchObject({ _tag: "ValidationFailed" });
        const refused = yield* client
          .createAccountingYear({ ...year, closes: 3 })
          .pipe(Effect.flip);
        expect(refused).toMatchObject({ _tag: "ValidationFailed" });
        // A first period still to come would stop today's work.
        const ahead = yield* client
          .createAccountingYear({ ...year, beginsOn: monthStart(-1) })
          .pipe(Effect.flip);
        expect(ahead).toMatchObject({ _tag: "ValidationFailed" });

        const made = yield* client.createAccountingYear(year);
        expect(made).toMatchObject({ current: { periodNo: 1 }, lastClosed: null, events: [] });
      }),
    ),
  );

  it.effect("is opened again by an Admin alone, the last one first, with a reason kept", () =>
    alone(
      Effect.gen(function* () {
        const client = yield* makeClient;
        const made = yield* close;
        expect(made).toMatchObject({ current: { periodNo: 4 }, lastClosed: { periodNo: 3 } });
        const reopen = (periodNo: number) =>
          client.reopenAccountingPeriod({ yearNo: YEAR, periodNo, reason: "ZZ late freight bill" });
        for (const role of ["accounts", "manager"] as const) {
          expect((yield* reopen(3).pipe(asRoles([role]), Effect.flip))._tag).toBe("Forbidden");
        }
        expect((yield* reopen(2).pipe(Effect.flip))._tag).toBe("InvalidState");
        const opened = yield* reopen(3);
        expect(opened).toMatchObject({
          current: { periodNo: 3 },
          lastClosed: { periodNo: 2 },
          events: [
            {
              yearNo: YEAR,
              periodNo: 3,
              kind: "reopened",
              by: "ZZ Test",
              reason: "ZZ late freight bill",
            },
          ],
        });
        expect(yield* reopen(2)).toMatchObject({ current: { periodNo: 2 } });
        // Closed again, both ends of it stay in the history.
        const again = yield* client.closeAccountingPeriod({ yearNo: YEAR, periodNo: 2 });
        expect(again.events.map((e) => [e.periodNo, e.kind]).sort()).toEqual([
          [2, "closed"],
          [2, "reopened"],
          [3, "reopened"],
        ]);
      }),
    ),
  );

  it.effect("takes no invoice: one dated in it is issued today, and none can be typed there", () =>
    alone(
      Effect.gen(function* () {
        const client = yield* makeClient;
        const customerCode = yield* newCustomer;
        const lines = [{ description: "ZZ boxes", quantity: 10, price: 2 }];
        const waiting = yield* client.createManualInvoice({
          customerCode,
          invoiceDate: SHUT,
          lines,
        });
        const counted = yield* client.createManualInvoice({
          customerCode,
          invoiceDate: SHUT,
          lines,
        });
        yield* client.issueInvoices({ invoiceNos: [counted.invoiceNo] });
        const calendar = yield* close;
        // One pending and one issued, both dated before the open month ends.
        expect(calendar).toMatchObject({ pendingInCurrent: expect.any(Number) });
        expect(calendar.pendingInCurrent).toBeGreaterThan(0);
        expect(calendar.unpostedInCurrent).toBeGreaterThan(0);

        yield* refusedAsClosed(
          client.issueInvoices({ invoiceNos: [waiting.invoiceNo], invoiceDate: SHUT }),
        );
        const before = yield* figures;
        const [issued] = yield* client.issueInvoices({ invoiceNos: [waiting.invoiceNo] });
        expect(issued).toMatchObject({ status: "issued", invoiceDate: today, periodNo: 4 });
        expect(yield* figures).toEqual(before);

        yield* refusedAsClosed(
          client.createManualInvoice({ customerCode, invoiceDate: SHUT, lines }),
        );
        const { orderNo } = yield* readyLine(customerCode);
        yield* refusedAsClosed(
          client.createDeposit({ salesOrderNo: orderNo, of: { percent: 50 }, invoiceDate: SHUT }),
        );
      }),
    ),
  );

  it.effect("keeps an issued invoice's figures and date, though not its words", () =>
    alone(
      Effect.gen(function* () {
        const client = yield* makeClient;
        const customerCode = yield* newCustomer;
        const raise = (invoiceDate: IsoDate) =>
          Effect.gen(function* () {
            const { invoiceNo } = yield* client.createManualInvoice({
              customerCode,
              invoiceDate,
              lines: [{ description: "ZZ boxes", quantity: 10, price: 2 }],
            });
            yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
            return yield* client.getInvoice({ invoiceNo });
          });
        const shut = yield* raise(SHUT);
        const open = yield* raise(today);
        yield* close;
        const amend = (invoiceNo: number, change: object) =>
          client.amendIssuedInvoice({ invoiceNo, reason: "ZZ agreed since", ...change });
        const line = shut.lines[0]!.id;
        yield* refusedAsClosed(
          amend(shut.invoiceNo, { lines: [{ invoiceLineId: line, price: 3 }] }),
        );
        yield* refusedAsClosed(
          amend(shut.invoiceNo, { lines: [{ invoiceLineId: line, quantity: 9 }] }),
        );
        yield* refusedAsClosed(amend(shut.invoiceNo, { invoiceDate: today }));
        yield* refusedAsClosed(amend(open.invoiceNo, { invoiceDate: SHUT }));
        const before = yield* figures;
        yield* amend(shut.invoiceNo, { customerPo: "ZZ-PO-LATE" });
        // The way round: a credit note today, which leaves the closed month as it is.
        const credit = yield* client.createCreditNote({
          invoiceNo: shut.invoiceNo,
          narrative: "ZZ price agreed since",
          lines: [{ invoiceLineId: line, percent: 10 }],
        });
        yield* client.issueInvoices({ invoiceNos: [credit.invoiceNo] });
        expect(yield* figures).toEqual(before);
      }),
    ),
  );

  it.effect("takes no credit note, and keeps the ones it has", () =>
    alone(
      Effect.gen(function* () {
        const client = yield* makeClient;
        const customerCode = yield* newCustomer;
        const { invoiceNo } = yield* client.createManualInvoice({
          customerCode,
          invoiceDate: SHUT,
          lines: [{ description: "ZZ boxes", quantity: 10, price: 2 }],
        });
        yield* client.issueInvoices({ invoiceNos: [invoiceNo] });
        const invoice = yield* client.getInvoice({ invoiceNo });
        const credit = (creditDate: IsoDate) =>
          client.createCreditNote({
            invoiceNo,
            narrative: "ZZ short",
            creditDate,
            lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 1 }],
          });
        const counted = yield* credit(SHUT);
        yield* client.issueInvoices({ invoiceNos: [counted.invoiceNo] });
        const waiting = yield* credit(SHUT);
        yield* close;

        yield* refusedAsClosed(credit(SHUT));
        yield* refusedAsClosed(
          client.createCreditOnAccount({
            customerCode,
            narrative: "ZZ goodwill",
            creditDate: SHUT,
            lines: [{ description: "ZZ goodwill", quantity: 1, price: 5 }],
          }),
        );
        yield* refusedAsClosed(
          client.voidInvoice({ invoiceNo: counted.invoiceNo, reason: "ZZ raised twice" }),
        );
        const before = yield* figures;
        const [issued] = yield* client.issueInvoices({ invoiceNos: [waiting.invoiceNo] });
        expect(issued).toMatchObject({ invoiceDate: today });
        // Never issued, it counts nowhere, so it can still go.
        const pending = yield* credit(today);
        yield* client.voidInvoice({ invoiceNo: pending.invoiceNo, reason: "ZZ raised twice" });
        expect(yield* figures).toEqual(before);
      }),
    ),
  );

  it.effect("takes no shipment, and none moves into it or out of it", () =>
    alone(
      Effect.gen(function* () {
        const client = yield* makeClient;
        const customerCode = yield* newCustomer;
        const { lineId } = yield* readyLine(customerCode);
        const ship = (despatchDate: IsoDate) =>
          client.createDespatch({
            customerCode,
            despatchDate,
            lines: [{ salesOrderLineId: lineId, quantity: 20 }],
          });
        const gone = yield* ship(SHUT);
        yield* close;
        yield* refusedAsClosed(ship(SHUT));
        const now = yield* ship(today);
        const correct = (despatchNo: number, despatchDate: IsoDate) =>
          client.correctDespatch({ despatchNo, despatchDate });
        yield* refusedAsClosed(correct(gone.despatchNo, today));
        yield* refusedAsClosed(correct(now.despatchNo, SHUT));
        yield* refusedAsClosed(
          client.recordCustomerReturn({
            despatchNo: gone.despatchNo,
            reason: "damaged",
            returnedOn: SHUT,
            lines: [
              { despatchLineId: gone.lines[0]!.id, quantity: 5, disposition: "restock" as const },
            ],
          }),
        );
        // Undone today, its stock comes back today.
        const before = yield* figures;
        yield* client.cancelDespatch({ despatchNo: gone.despatchNo, reason: "ZZ never left" });
        expect(yield* figures).toEqual(before);
      }),
    ),
  );

  it.effect("takes no movement of stock, and a count posted late moves it in the open one", () =>
    alone(
      Effect.gen(function* () {
        const client = yield* makeClient;
        const { partId } = yield* readyLine(yield* newCustomer);
        const sql = yield* SqlClient.SqlClient;
        const locationCode = yield* fixtures.referenceCode("location", zz("L"));
        const glue = yield* client.createPart({ kind: "other", partNo: zz("G"), sheetCost: 1 });
        yield* client.adjustStock({
          partId: glue.id,
          quantityDelta: 20,
          reasonText: "ZZ opening",
          locationCode,
          movedOn: SHUT,
          confirmSharedStock: true,
        });
        yield* close;
        const why = { reasonText: "ZZ found" };
        yield* refusedAsClosed(
          client.adjustStock({ partId, quantityDelta: 5, movedOn: SHUT, ...why }),
        );
        yield* refusedAsClosed(
          client.adjustPalletStock({
            partId,
            pallets: [],
            add: { pallets: 1, quantity: 5 },
            movedOn: SHUT,
            ...why,
          }),
        );
        yield* refusedAsClosed(client.recordWarehouseUse({ partId, quantity: 1, movedOn: SHUT }));

        const take = yield* client.createStocktake({ scope: "material", locationCode });
        const line = take.lines[0]!.id;
        yield* client.recordStocktakeCount({ stocktakeId: take.id, lineId: line, quantity: 25 });
        yield* sql`
          UPDATE stocktake_counts SET counted_at = ${SHUT}::date + time '12:00' WHERE line_id = ${line}
        `;
        const before = yield* figures;
        yield* client.postStocktake({
          id: take.id,
          confirmMoved: [{ lineId: line, currentQty: 20 }],
        });
        const [moved] = yield* sql`
          SELECT moved_on::text AS "movedOn" FROM stock_movements
          WHERE part_id = ${glue.id} AND type = 'stocktake'
        `;
        expect(moved).toEqual({ movedOn: OPEN });
        expect(yield* figures).toEqual(before);
      }),
    ),
  );

  it.effect("takes no work keyed late: board issued, boxes booked to stock, kits assembled", () =>
    alone(
      Effect.gen(function* () {
        const client = yield* makeClient;
        const sql = yield* SqlClient.SqlClient;
        const customerCode = yield* newCustomer;
        const { specNo } = yield* fixtures.spec(customerCode);
        const { line } = yield* client.createOrderFromSpec({
          specNo,
          quantity: 100,
          price: 2,
          dueOn: plusDays(today, 30),
        });
        const board = yield* client.createPart({ kind: "other", partNo: zz("B"), sheetCost: 1 });
        const pallet = yield* client.adjustStock({
          partId: board.id,
          quantityDelta: 50,
          reasonText: "ZZ opening",
          confirmSharedStock: true,
        });

        const part = yield* fixtures.spec(customerCode);
        const kit = yield* fixtures.spec(customerCode, { status: "pending" });
        yield* client.setSpecComponents({
          specNo: kit.specNo,
          components: [{ componentSpecNo: part.specNo, qtyPerKit: 1 }],
        });
        yield* sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${kit.specVersionId}`;
        yield* (yield* StockLedger).receive({
          type: "production_receipt",
          partId: yield* fixtures.finishedPart(part.specVersionId, customerCode),
          quantity: 10,
          unitCost: 1,
          reference: "test stock",
        });
        const kits = yield* client.createOrderFromSpec({
          specNo: kit.specNo,
          quantity: 10,
          price: 9,
          dueOn: plusDays(today, 30),
        });
        const crewLeadCode = yield* fixtures.referenceCode("operator", zz("O"));
        yield* close;

        const woNo = line.worksOrderNo!;
        const at = new Date(`${SHUT}T20:00:00Z`);
        yield* refusedAsClosed(
          client.issueMaterial({
            woNo,
            palletId: pallet.id,
            quantity: 10,
            substitute: true,
            issuedAt: at,
          }),
        );
        yield* refusedAsClosed(
          client.bookToStock({ woNo, quantity: 10, receivedAt: at, reason: "ZZ found" }),
        );
        yield* refusedAsClosed(
          client.assembleKits({
            woNo: kits.line.worksOrderNo!,
            quantity: 10,
            crewLeadCode,
            crewSize: 1,
            assembledAt: at,
          }),
        );
      }),
    ),
  );

  it.effect("takes no receipt, return or change of rate, but any supplier's bill or credit", () =>
    alone(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* makeClient;
        const supplierCode = yield* fixtures.supplier();
        yield* client.updateSupplier({ code: supplierCode, paymentTerms: "Net 30" } as never);
        const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
        const po = yield* client.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [{ description: "ZZ glue", quantity: 100, unitCode: "EAC", price: 2 }],
        });
        const receive = (receivedOn: IsoDate) =>
          client.receiveGoods({
            poNo: po.poNo,
            receivedOn,
            lines: [{ poLineId: po.lines[0]!.id, quantity: 20 }],
          });
        const grn = yield* receive(SHUT);
        const grnLineId = grn.lines[0]!.id;
        const bill = (invoiceNo: string) =>
          client.allocatePurchaseInvoice({
            supplierCode,
            invoiceNo,
            invoiceDate: SHUT,
            receipts: [{ grnLineId, quantity: 5, value: 10 }],
            taxes: [{ taxCode, value: 0.5 }],
          });
        const counted = yield* bill("ZZ-1");
        expect(counted.accountingDate).toBe(SHUT);
        yield* close;

        yield* refusedAsClosed(receive(SHUT));
        yield* refusedAsClosed(
          client.returnToSupplier({ grnLineId, quantity: 1, reason: "ZZ split", returnedOn: SHUT }),
        );
        const before = yield* figures;
        // The bill comes in after its month closed: its own date stays, for the due date.
        const late = yield* bill("ZZ-2");
        expect(late).toMatchObject({
          invoiceDate: SHUT,
          accountingDate: OPEN,
          dueDate: plusDays(SHUT, 30),
        });
        const credit = yield* client.recordSupplierCredit({
          supplierCode,
          creditNo: "ZZ-C",
          creditDate: SHUT,
          lines: [{ description: "ZZ short", value: 1 }],
        });
        expect(credit).toMatchObject({ invoiceDate: SHUT, accountingDate: OPEN });
        // The reports take it in the open month, not its own.
        const inMonth = (from: IsoDate, to: IsoDate) =>
          client
            .listPurchaseInvoices({ supplierCode, invoicedFrom: from, invoicedTo: to })
            .pipe(Effect.map((rows) => rows.map((r) => r.invoiceNo).sort()));
        expect(yield* inMonth(monthStart(1), plusDays(OPEN, -1))).toEqual(["ZZ-1"]);
        expect(yield* inMonth(OPEN, today)).toEqual(["ZZ-2", "ZZ-C"]);
        // Still open, its date can be put right either way.
        const moved = yield* client.updatePurchaseInvoice({
          id: late.id,
          invoiceDate: today,
          dueDate: null,
        });
        expect(moved.accountingDate).toBe(today);
        const back = yield* client.updatePurchaseInvoice({ id: late.id, invoiceDate: SHUT });
        expect(back.accountingDate).toBe(OPEN);
        // One counted in the closed month keeps its value and tax; its words can change.
        const dated = yield* client.updatePurchaseInvoice({
          id: counted.id,
          invoiceDate: plusDays(SHUT, 1),
        });
        expect(dated.accountingDate).toBe(SHUT);
        yield* client.updatePurchaseInvoice({ id: counted.id, notes: "ZZ checked" });
        expect(yield* figures).toEqual(before);
        yield* refusedAsClosed(
          client.updatePurchaseInvoice({ id: counted.id, taxes: [{ taxCode, value: 0.7 }] }),
        );
        yield* refusedAsClosed(client.removePurchaseInvoiceLine({ id: counted.lines[0]!.id }));
        yield* refusedAsClosed(bill("ZZ-1"));

        // What a US$ invoice came to in C$ stays: its PO's rate does.
        yield* sql`UPDATE purchase_orders SET currency_code = 'USD', exchange_rate = 1.3
                   WHERE po_no = ${po.poNo}`;
        yield* refusedAsClosed(client.updatePurchaseOrder({ poNo: po.poNo, exchangeRate: 1.4 }));
      }),
    ),
  );
});
