import { expect, layer } from "@effect/vitest";
import {
  CallOffRpcs,
  DespatchRpcs,
  type IsoDate,
  OrderEntryRpcs,
  QuoteRpcs,
  SalesOrderRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { QuoteHandlers } from "../src/quoting/handlers.ts";
import { CallOffHandlers } from "../src/sales/call-off-handlers.ts";
import { OrderEntryHandlers, SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Customer price increases by ship date (docs/departures.md, "Price increases apply by ship
 * date"): what an order entered before the date still has to ship bills the new price from it.
 * Dates are in the past, as in selling-prices.test.ts, unless the test is rolled back.
 */

const day = (s: string) => s as IsoDate;
const BEFORE = day("2021-05-31");
const EFFECTIVE = day("2021-06-01");
const AFTER = day("2021-06-15");
const LATER = day("2021-09-01");
const DUE = day("2034-07-15");

const clients = Effect.all({
  callOffs: RpcTest.makeClient(CallOffRpcs),
  despatch: RpcTest.makeClient(DespatchRpcs),
  entry: RpcTest.makeClient(OrderEntryRpcs),
  orders: RpcTest.makeClient(SalesOrderRpcs),
  quotes: RpcTest.makeClient(QuoteRpcs),
});

/** A customer (in `currency`) with an approved item: breaks 500 at C$2.00 and 1000 at C$1.50. */
const account = (currency = "CAD") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const customerCode = yield* fixtures.customer(zz("C"), { name: "ZZ Ship date", taxCode });
    yield* sql`UPDATE customers SET currency_code = ${currency} WHERE code = ${customerCode}`;
    return { customerCode, spec: yield* fixtures.spec(customerCode) };
  }).pipe(Effect.orDie);

/** An order for `quantity` of an item dated before the increases, with stock to ship it. */
const order = (
  specNo: string,
  quantity: number,
  options: { readonly price?: number; readonly orderDate?: IsoDate } = {},
) =>
  Effect.gen(function* () {
    const { orders } = yield* clients;
    const { line } = yield* orders.createOrderFromSpec({
      specNo: specNo as never,
      quantity,
      dueOn: DUE,
      orderDate: options.orderDate ?? BEFORE,
      orderType: "sales_only",
      ...(options.price === undefined ? {} : { price: options.price, priceReason: "ZZ agreed" }),
    });
    yield* (yield* StockLedger)
      .receive({
        type: "production_receipt",
        partId: line.partId,
        quantity,
        unitCost: 1,
        reference: "ZZ stock",
      })
      .pipe(Effect.orDie);
    return line;
  });

const increase = (
  customerCode: string,
  pct: number,
  effectiveDate: IsoDate = EFFECTIVE,
  excludeItems: ReadonlyArray<string> = [],
) =>
  Effect.gen(function* () {
    const { quotes } = yield* clients;
    const draft = yield* quotes.savePriceIncrease({
      kind: "customer",
      name: `ZZ ship date ${pct}%`,
      effectiveDate,
      defaultPct: pct,
      customers: [{ customerCode, pct, reason: "" }],
      excludeItems,
    });
    return yield* quotes.applyPriceIncrease({ id: draft.id });
  });

/** Ships part of a line; the price per unit its invoice line bills. */
const ship = (customerCode: string, lineId: number, quantity: number, despatchDate: IsoDate) =>
  Effect.gen(function* () {
    const { despatch } = yield* clients;
    const sql = yield* SqlClient.SqlClient;
    const { despatchNo } = yield* despatch.createDespatch({
      customerCode,
      despatchDate,
      lines: [{ salesOrderLineId: lineId, quantity }],
    });
    const [row] = yield* sql<{ price: number; goods: number }>`
      SELECT il.price::float8 AS price, il.goods_value::float8 AS goods
      FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
      WHERE i.despatch_no = ${despatchNo} AND NOT il.is_charge
    `.pipe(Effect.orDie);
    return row!;
  });

const lineOf = (orderNo: number) =>
  Effect.gen(function* () {
    const { orders } = yield* clients;
    return (yield* orders.getSalesOrder({ orderNo })).lines[0]!;
  });

layer(
  testLayer(
    Layer.mergeAll(
      CallOffHandlers,
      DespatchHandlers,
      OrderEntryHandlers,
      QuoteHandlers,
      SalesOrderHandlers,
    ),
  ),
)("customer price increases on open orders", (it) => {
  it.effect("bills a blanket order's call-offs by the day each ships", () =>
    Effect.gen(function* () {
      const { callOffs } = yield* clients;
      const { customerCode, spec } = yield* account();
      const line = yield* order(spec.specNo, 1000);
      yield* callOffs.setCallOffs({
        lineId: line.id,
        callOffs: [
          { dueOn: BEFORE, quantity: 300, reference: "ZZ-1" },
          { dueOn: AFTER, quantity: 300, reference: "ZZ-2" },
          { dueOn: DUE, quantity: 400, reference: "ZZ-3" },
        ],
      });
      const approved = yield* increase(customerCode, 10);

      // Nobody has gone through the list: the ship date alone decides, at the break the whole
      // 1000 was priced at.
      expect(yield* ship(customerCode, line.id, 300, BEFORE)).toEqual({ price: 1.5, goods: 450 });
      expect(yield* ship(customerCode, line.id, 300, EFFECTIVE)).toEqual({
        price: 1.65,
        goods: 495,
      });
      expect(yield* lineOf(line.orderNo)).toMatchObject({
        price: 1.65,
        priceIncreaseId: approved.id,
        preIncreasePrice: 1.5,
      });
      // A shipment of the day before, keyed late, is still at the price of its day, and leaves
      // the order's price as it is.
      expect((yield* ship(customerCode, line.id, 100, BEFORE)).price).toBe(1.5);
      expect((yield* ship(customerCode, line.id, 300, AFTER)).price).toBe(1.65);
    }),
  );

  it.effect("puts the order back at its price when the BOL that raised it is cancelled", () =>
    Effect.gen(function* () {
      const { despatch } = yield* clients;
      const { customerCode, spec } = yield* account();
      const line = yield* order(spec.specNo, 1000);
      const first = yield* increase(customerCode, 10);
      const second = yield* increase(customerCode, 10, LATER);
      const shipOn = (despatchDate: IsoDate) =>
        despatch
          .createDespatch({
            customerCode,
            despatchDate,
            lines: [{ salesOrderLineId: line.id, quantity: 100 }],
          })
          .pipe(Effect.map((d) => d.despatchNo));
      const cancel = (despatchNo: number) =>
        despatch.cancelDespatch({ despatchNo, reason: "ZZ wrong day" });
      const at = lineOf(line.orderNo).pipe(
        Effect.map((l) => [l.price, l.priceIncreaseId, l.preIncreasePrice]),
      );
      const before = [1.5, null, null];
      const raised = [1.65, first.id, 1.5];
      expect(yield* at).toEqual(before);

      const only = yield* shipOn(EFFECTIVE);
      expect(yield* at).toEqual(raised);
      yield* cancel(only);
      expect(yield* at).toEqual(before);

      // A second BOL at the new price keeps the order there until it is cancelled too.
      const one = yield* shipOn(EFFECTIVE);
      const two = yield* shipOn(AFTER);
      yield* cancel(one);
      expect(yield* at).toEqual(raised);
      // And one that raised it further goes back a step.
      const three = yield* shipOn(LATER);
      expect(yield* at).toEqual([1.815, second.id, 1.65]);
      yield* cancel(three);
      expect(yield* at).toEqual(raised);
      yield* cancel(two);
      expect(yield* at).toEqual(before);

      // Priced by hand since, it stays as priced.
      const last = yield* shipOn(EFFECTIVE);
      const { orders } = yield* clients;
      yield* orders.updateOrderLine({ lineId: line.id, price: 1.7, priceReason: "ZZ agreed" });
      yield* cancel(last);
      expect((yield* lineOf(line.orderNo)).price).toBe(1.7);
    }),
  );

  it.effect("keeps a BOL's ship date on its side of an increase", () =>
    Effect.gen(function* () {
      const { despatch } = yield* clients;
      const { customerCode, spec } = yield* account();
      const excluded = yield* fixtures.spec(customerCode);
      const raised = yield* order(spec.specNo, 1000);
      const left = yield* order(excluded.specNo, 1000);
      const approved = yield* increase(customerCode, 10, EFFECTIVE, [excluded.specNo]);
      const shipped = (lineId: number, despatchDate: IsoDate) =>
        despatch
          .createDespatch({
            customerCode,
            despatchDate,
            lines: [{ salesOrderLineId: lineId, quantity: 100 }],
          })
          .pipe(Effect.map((d) => d.despatchNo));

      // Over the date either way, the pending invoice would bill the wrong day's price.
      const early = yield* shipped(raised.id, BEFORE);
      const late = yield* shipped(raised.id, EFFECTIVE);
      for (const [despatchNo, despatchDate] of [
        [early, EFFECTIVE],
        [late, BEFORE],
      ] as const) {
        const refused = yield* despatch
          .correctDespatch({ despatchNo, despatchDate })
          .pipe(Effect.flip);
        expect(refused).toMatchObject({ _tag: "InvalidState" });
        expect(refused.message).toContain(approved.name);
      }
      expect(
        yield* despatch.correctDespatch({ despatchNo: late, despatchDate: AFTER }),
      ).toMatchObject({ despatchDate: AFTER });
      // What the increase leaves out costs the same on either day.
      const other = yield* shipped(left.id, BEFORE);
      expect(
        yield* despatch.correctDespatch({ despatchNo: other, despatchDate: AFTER }),
      ).toMatchObject({ despatchDate: AFTER });
    }),
  );

  it.effect("lists open lines to raise, keep or decide, and leaves out what it excludes", () =>
    Effect.gen(function* () {
      const { orders, quotes } = yield* clients;
      const { customerCode, spec } = yield* account();
      const excluded = yield* fixtures.spec(customerCode);
      const onFile = yield* order(spec.specNo, 1000);
      const kept = yield* order(spec.specNo, 1000);
      const typed = yield* order(spec.specNo, 1000, { price: 1.23 });
      const left = yield* order(excluded.specNo, 1000);
      const approved = yield* increase(customerCode, 10, EFFECTIVE, [excluded.specNo]);
      const list = quotes
        .listIncreaseOrderLines({ increaseId: approved.id })
        .pipe(Effect.map((ls) => ls.map((l) => [l.lineId, l.newPrice, l.basis])));

      expect(yield* list).toEqual([
        [onFile.id, 1.65, "file"],
        [kept.id, 1.65, "file"],
        [typed.id, 1.353, "typed"],
      ]);

      // Raised at the price that was on the list, or not at all.
      const moved = yield* quotes
        .raiseOrderLinePrices({
          increaseId: approved.id,
          lines: [{ lineId: onFile.id, newPrice: 1.6 }],
        })
        .pipe(Effect.flip);
      expect(moved._tag).toBe("InvalidState");
      yield* quotes.raiseOrderLinePrices({
        increaseId: approved.id,
        lines: [{ lineId: onFile.id, newPrice: 1.65 }],
      });
      yield* quotes.keepOrderLinePrices({
        increaseId: approved.id,
        lineIds: [kept.id],
        reason: "ZZ agreed",
      });
      expect(yield* list).toEqual([[typed.id, 1.353, "typed"]]);
      expect(yield* lineOf(kept.orderNo)).toMatchObject({
        price: 1.5,
        rolledBackFrom: 1.65,
        rollbackReason: "ZZ agreed",
        rolledBackIncreaseName: approved.name,
      });

      // Only a price from file goes up on its own: an exception, a typed price nobody has
      // decided on and an item left out ship at the order's price.
      const shipped = (lineId: number) =>
        ship(customerCode, lineId, 500, AFTER).pipe(Effect.map((l) => l.price));
      expect(yield* shipped(onFile.id)).toBe(1.65);
      expect(yield* shipped(kept.id)).toBe(1.5);
      expect(yield* shipped(typed.id)).toBe(1.23);
      expect(yield* shipped(left.id)).toBe(1.5);

      // Undoing it puts back what is still open of the lines it raised.
      yield* quotes.undoPriceIncrease({ id: approved.id });
      expect(yield* lineOf(onFile.orderNo)).toMatchObject({ price: 1.5, priceIncreaseId: null });

      // An order dated from the increase on is not on the list: it was entered at the price.
      const again = yield* quotes.applyPriceIncrease({ id: approved.id });
      const fresh = yield* orders.createOrderFromSpec({
        specNo: spec.specNo,
        quantity: 1000,
        dueOn: DUE,
        orderDate: EFFECTIVE,
      });
      expect(fresh.line.price).toBe(1.65);
      const waiting = yield* quotes.listIncreaseOrderLines({ increaseId: again.id });
      expect(waiting.map((l) => l.lineId)).not.toContain(fresh.line.id);
    }),
  );

  it.effect("takes an order through every increase since, and from its own date only", () =>
    rolledBack(
      Effect.gen(function* () {
        const { quotes } = yield* clients;
        const { customerCode, spec } = yield* account();
        const line = yield* order(spec.specNo, 1000);
        const first = yield* increase(customerCode, 10);
        const second = yield* increase(customerCode, 10, LATER);
        const future = yield* increase(customerCode, 10, day("2099-01-01"));

        // 1.50, 1.65, 1.815: at the later date the order bills both.
        expect((yield* ship(customerCode, line.id, 200, AFTER)).price).toBe(1.65);
        expect((yield* ship(customerCode, line.id, 200, LATER)).price).toBe(1.815);
        expect(yield* lineOf(line.orderNo)).toMatchObject({
          priceIncreaseId: second.id,
          preIncreasePrice: 1.65,
        });
        expect(yield* quotes.listIncreaseOrderLines({ increaseId: first.id })).toEqual([]);

        // Approved ahead: not raised before its date, but an exception can be agreed.
        const [waiting] = yield* quotes.listIncreaseOrderLines({ increaseId: future.id });
        expect(waiting).toMatchObject({ lineId: line.id, price: 1.815, leftToShip: 600 });
        const early = yield* quotes
          .raiseOrderLinePrices({
            increaseId: future.id,
            lines: [{ lineId: line.id, newPrice: waiting!.newPrice }],
          })
          .pipe(Effect.flip);
        expect(early._tag).toBe("InvalidState");
        yield* quotes.keepOrderLinePrices({
          increaseId: future.id,
          lineIds: [line.id],
          reason: "ZZ blanket price held",
        });
        expect((yield* ship(customerCode, line.id, 600, day("2099-02-01"))).price).toBe(1.815);
      }),
    ),
  );

  it.effect("raises a US dollar order in its own dollars, at its own rate", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`
          INSERT INTO quoting_settings (id, value) VALUES (1, '{"usdSell": 1.25}')
          ON CONFLICT (id) DO UPDATE SET value = quoting_settings.value || '{"usdSell": 1.25}'
        `.pipe(Effect.orDie);
        const { customerCode, spec } = yield* account("USD");
        // C$1.50 / 1.25, then the raised C$1.65 / 1.25.
        const line = yield* order(spec.specNo, 1000);
        expect(line.price).toBe(1.2);
        yield* increase(customerCode, 10);
        yield* sql`UPDATE quoting_settings SET value = value || '{"usdSell": 1.5}'`.pipe(
          Effect.orDie,
        );
        expect((yield* ship(customerCode, line.id, 1000, AFTER)).price).toBe(1.32);
      }),
    ),
  );
});
