import { expect } from "@effect/vitest";
import { businessDate, type IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { PurchaseInvoiceHandlers } from "../src/purchasing/invoiceHandlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { Sequences } from "../src/shared/Sequences.ts";
import { StockHandlers, StockReportHandlers } from "../src/stock/handlers.ts";
import { fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

const daysAgo = (n: number) => businessDate(new Date(Date.now() - n * 86_400_000));

const TestLive = testLayer(
  Layer.mergeAll(
    DespatchHandlers,
    ProductionHandlers,
    PurchaseInvoiceHandlers,
    PurchasingHandlers,
    StockHandlers,
    StockReportHandlers,
  ),
);

/** What part `partId` is worth as at `asAt`, on the valuation screen. */
const valueAt = (partId: number, asAt: IsoDate) =>
  Effect.gen(function* () {
    return (yield* rpc.stockValuation({ partId, asAt })).totalValue;
  });

layer(TestLive)("stock value by the date on the paperwork (B-2)", (it) => {
  it("a receipt keyed late counts on the day it was received, in both accruals", function* () {
    const supplierCode = yield* fixtures.supplier();
    const [part] = yield* sql<{ id: number }>`
        INSERT INTO parts (part_no, kind, description) VALUES (${zz("O")}, 'other', 'ZZ labels')
        RETURNING id
      `;
    const po = yield* rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      lines: [
        { partId: part!.id, description: "ZZ labels", quantity: 10, unitCode: "EAC", price: 7 },
      ],
    });
    const grn = yield* rpc.receiveGoods({
      poNo: po.poNo,
      receivedOn: daysAgo(3),
      lines: [{ poLineId: po.lines[0]!.id, quantity: 10 }],
    });
    const accrued = (asOf: IsoDate) =>
      rpc.receivedNotInvoiced({ supplierCode, asOf }).pipe(Effect.map((r) => r.homeTotal));
    expect(yield* valueAt(part!.id, daysAgo(4))).toBe(0);
    expect(yield* accrued(daysAgo(4))).toBe(0);
    expect(yield* valueAt(part!.id, daysAgo(3))).toBe(70);
    expect(yield* accrued(daysAgo(3))).toBe(70);

    // Cancelled today, it still counts for the days before, on both.
    yield* rpc.cancelGoodsReceipt({ grnNo: grn.grnNo });
    expect(yield* valueAt(part!.id, daysAgo(1))).toBe(70);
    expect(yield* accrued(daysAgo(1))).toBe(70);
    expect(yield* valueAt(part!.id, daysAgo(0))).toBe(0);
    expect(yield* accrued(daysAgo(0))).toBe(0);
  });

  it("a BOL takes its stock off on its own date, and cancelling one gives it back", function* () {
    const ledger = yield* StockLedger;
    const customerCode = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
        INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${customerCode})
      `;
    const [line] = yield* sql<{ id: number }>`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       due_on)
        VALUES (${orderNo}, 1, ${partId}, 'sales_only', 1000, 2, current_date)
        RETURNING id
      `;
    const made = (movedOn: IsoDate) =>
      ledger.receive({
        type: "adjustment",
        partId,
        quantity: 100,
        unitCost: 1,
        reference: "test",
        movedOn,
      });
    const ship = (palletId: number, despatchDate: IsoDate) =>
      rpc.createDespatch({
        customerCode: customerCode as never,
        despatchDate,
        lines: [
          {
            salesOrderLineId: line!.id,
            quantity: 100,
            pallets: [{ palletId, quantity: 100 }],
          },
        ],
      });

    yield* ship(yield* made(daysAgo(9)), daysAgo(5));
    expect(yield* valueAt(partId, daysAgo(6))).toBe(100);
    expect(yield* valueAt(partId, daysAgo(5))).toBe(0);

    // Dated tomorrow, the goods are still here today; cancelled, they never left.
    const ahead = yield* ship(yield* made(daysAgo(0)), daysAgo(-1));
    expect(yield* valueAt(partId, daysAgo(0))).toBe(100);
    expect(yield* valueAt(partId, daysAgo(-1))).toBe(0);
    // The stock list has them gone already, so it counts no value against its 0 on hand.
    expect((yield* rpc.getPart({ id: partId })).physical).toBe(0);
    expect(yield* rpc.stockValuation({ partId })).toMatchObject({
      lines: [],
      totalValue: 0,
      // The day's own value, which the list's tile shows, is the valuation report's.
      dayEnd: { value: 100 },
      datedLater: -100,
    });
    expect(yield* rpc.finishedStockValuation({ customerCode })).toMatchObject({
      totalValue: 100,
      datedLater: -100,
    });
    yield* rpc.cancelDespatch({ despatchNo: ahead.despatchNo, reason: "ZZ" });
    expect(yield* valueAt(partId, daysAgo(0))).toBe(100);
    expect(yield* valueAt(partId, daysAgo(-1))).toBe(100);

    // Booked in after the BOL's date: it was never in stock, not less than nothing.
    const late = yield* fixtures.finishedPart(
      (yield* fixtures.spec(customerCode)).specVersionId,
      customerCode,
    );
    const palletId = yield* ledger.receive({
      type: "production_receipt",
      partId: late,
      quantity: 40,
      unitCost: 1,
      reference: "test",
    });
    yield* ledger.take({
      type: "despatch_issue",
      palletId,
      quantity: 40,
      reference: "test",
      movedOn: daysAgo(4),
    });
    expect(yield* valueAt(late, daysAgo(4))).toBe(0);
    expect(yield* valueAt(late, daysAgo(0))).toBe(0);
  });

  it("an adjustment, an issue and stock split since count on the day they happened", function* () {
    const ledger = yield* StockLedger;
    const customerCode = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const pallet = yield* rpc.adjustStock({
      partId,
      quantityDelta: 100,
      unitCost: 2,
      reasonText: "ZZ found",
      movedOn: daysAgo(8),
    });
    const split = yield* rpc.splitPallet({ palletId: pallet.id, quantity: 40 });
    yield* ledger.take({
      type: "despatch_issue",
      palletId: split.to.id,
      quantity: 40,
      reference: "test",
      movedOn: daysAgo(5),
    });
    expect(yield* valueAt(partId, daysAgo(9))).toBe(0);
    expect(yield* valueAt(partId, daysAgo(8))).toBe(200);
    expect(yield* valueAt(partId, daysAgo(5))).toBe(120);
    const [latest] = yield* rpc.listStockMovements({ partId });
    expect(latest!.movedOn).toBe(daysAgo(5));

    yield* rpc
      .adjustStock({
        partId,
        palletId: pallet.id,
        quantityDelta: -1,
        reasonText: "ZZ",
        movedOn: daysAgo(-1),
      })
      .pipe(refusedAs("ValidationFailed"));
  });
});

layer(TestLive)("valuations say what they leave out (B-20, B-21, B-24)", (it) => {
  it.rolledBack("the total and the counts cover every line, past the 5,000 listed", function* () {
    const from = zz("V");
    // Search and history triggers are most of the time 5,001 parts take.
    yield* sql`SET LOCAL session_replication_role = replica`;
    yield* sql`
          WITH p AS (
            INSERT INTO parts (part_no, kind, description)
            SELECT ${from} || lpad(n::text, 5, '0'), 'other', 'ZZ' FROM generate_series(1, 5001) n
            RETURNING id
          ), l AS (
            INSERT INTO pallets (part_id, location_code, quantity, unit_cost, reference)
            SELECT id, 'WHSE', 1, 2, 'ZZ' FROM p RETURNING id, part_id
          )
          INSERT INTO stock_movements (part_id, pallet_id, type, quantity_delta, unit_cost,
                                       stock_after, location_code, moved_on)
          SELECT part_id, id, 'adjustment', 1, 2, 1, 'WHSE', current_date FROM l
        `;
    const valuation = yield* rpc.materialStockValuation({ partFrom: from, partTo: from });
    expect(valuation.lines).toHaveLength(5000);
    expect(valuation).toMatchObject({ lineCount: 5001, totalValue: 10002, noCostLines: 0 });
  });

  it("counts stock at no cost, but not trim or pallets kept from deliveries", function* () {
    const ledger = yield* StockLedger;
    const from = zz("N");
    const held = (suffix: string, type: "adjustment" | "trim" | "pallet_reuse", unitCost: number) =>
      Effect.gen(function* () {
        const [part] = yield* sql<{ id: number }>`
            INSERT INTO parts (part_no, kind, description)
            VALUES (${from + suffix}, 'other', 'ZZ') RETURNING id
          `;
        yield* ledger.receive({ type, partId: part!.id, quantity: 5, unitCost, reference: "ZZ" });
        return part!.id;
      });
    const free = yield* held("A", "adjustment", 0);
    yield* held("B", "adjustment", 3);
    yield* held("C", "pallet_reuse", 0);

    const range = { partFrom: from, partTo: from };
    const all = yield* rpc.materialStockValuation(range);
    expect(all).toMatchObject({ lineCount: 3, noCostLines: 1, totalValue: 15 });
    const only = yield* rpc.materialStockValuation({ ...range, noCostOnly: true });
    expect(only.lines.map((l) => [l.partId, l.noCostQty])).toEqual([[free, 5]]);
    expect(
      (yield* rpc.stockValuation({ partId: free, noCostOnly: true })).lines[0]!.noCostQty,
    ).toBe(5);
  });

  it("flags goods received on a US$ PO with no rate instead of counting them as C$", function* () {
    const supplierCode = yield* fixtures.supplier();
    const received = (price: number) =>
      Effect.gen(function* () {
        const po = yield* rpc.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [{ description: "ZZ tape", quantity: 1, unitCode: "EAC", price }],
        });
        yield* rpc.setPurchaseOrderCharges({
          poNo: po.poNo,
          charges: [{ description: "ZZ freight", value: 7 }],
        });
        yield* rpc.receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: po.lines[0]!.id, quantity: 1 }],
        });
        return po.poNo;
      });
    yield* received(50);
    const us = yield* received(1000);
    yield* sql`
        UPDATE purchase_orders SET currency_code = 'USD', exchange_rate = NULL WHERE po_no = ${us}
      `;
    const accrual = yield* rpc.receivedNotInvoiced({ supplierCode });
    expect(accrual).toMatchObject({
      lineCount: 2,
      homeTotal: 50,
      noRateLines: 1,
      noPriceLines: 0,
    });
    expect(accrual.lines.map((l) => l.homeValue)).toEqual([50, null]);
    const charges = yield* rpc.listUnbilledPurchaseCharges({ supplierCode });
    expect(charges.map((c) => c.homeValue)).toEqual([7, null]);
  });
});
