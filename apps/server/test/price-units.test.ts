import { expect, layer } from "@effect/vitest";
import {
  InvoiceRpcs,
  type IsoDate,
  OrderEntryRpcs,
  OrderReportRpcs,
  SalesOrderRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { OrderReportHandlers } from "../src/reports/handlers.ts";
import { OrderEntryHandlers, SalesOrderHandlers } from "../src/sales/handlers.ts";
import { toPiecePrice, toUnitPrice } from "../src/sales/OrderPricing.ts";
import { OUTSTANDING_VALUE, VALUE_TO_SHIP } from "../src/shared/LineValue.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Spec breaks and customer bands hold a price per piece, whatever the spec's price unit
 * (`SpecRepo.setQtyBreaks` works it out as cost per 1,000 / 1,000 x markup). An order line
 * holds its price per its price unit, so pricing a line converts: x 100 for HUN, x 1,000 for
 * THO, and x the quantity for a lot (the price is the whole lot's).
 */

const DUE = "2034-09-01" as IsoDate;

const clients = Effect.all({
  entry: RpcTest.makeClient(OrderEntryRpcs),
  orders: RpcTest.makeClient(SalesOrderRpcs),
  invoices: RpcTest.makeClient(InvoiceRpcs),
  reports: RpcTest.makeClient(OrderReportRpcs),
});

/** A customer and an approved spec in `unit`: breaks 500 at 2.00 and 1,000 at 1.50 a piece. */
const specIn = (unit: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer(zz("C"), { name: "ZZ Price units" });
    const spec = yield* fixtures.spec(customerCode);
    yield* sql`UPDATE spec_versions SET price_unit_code = ${unit} WHERE id = ${spec.specVersionId}`;
    return { customerCode, ...spec };
  }).pipe(Effect.orDie);

const bandsOf = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql<{ fromQty: number; price: number }>`
      SELECT b.from_qty AS "fromQty", b.price_each::float8 AS price
      FROM customer_price_bands b JOIN customer_prices cp ON cp.id = b.customer_price_id
      WHERE cp.customer_code = ${customerCode} ORDER BY b.from_qty
    `;
  }).pipe(Effect.orDie);

/** Its breaks taken off, so only what its first order paid prices it. */
const withoutBreaks = (specNo: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      DELETE FROM spec_qty_breaks WHERE spec_version_id IN (
        SELECT v.id FROM spec_versions v JOIN specs s ON s.id = v.spec_id WHERE s.item_no = ${specNo})
    `;
  }).pipe(Effect.orDie);

/** Each unit: the line price for 1,000 and for 500, per the unit. */
const cases = [
  { unit: "EAC", at1000: 1.5, at500: 2 },
  { unit: "THO", at1000: 1500, at500: 2000 },
  { unit: "LOT", at1000: 1500, at500: 1000 },
] as const;

layer(
  testLayer(
    Layer.mergeAll(
      OrderEntryHandlers,
      SalesOrderHandlers,
      DespatchHandlers,
      InvoiceHandlers,
      OrderReportHandlers,
    ),
  ),
)("price units", (it) => {
  for (const c of cases) {
    it.effect(`prices a ${c.unit} item's order line in its unit, worth the same in dollars`, () =>
      Effect.gen(function* () {
        const { entry, orders, invoices } = yield* clients;
        const { customerCode, specNo } = yield* specIn(c.unit);

        const preview = yield* entry.previewOrderLine({
          specNo,
          versionNo: 1,
          quantity: 1000,
        });
        expect(preview).toMatchObject({
          priceUnitCode: c.unit,
          price: c.at1000,
          lineValue: 1500,
          proposed: { source: "break", price: c.at1000 },
        });

        const order = yield* entry.enterSalesOrder({
          customerCode,
          lines: [{ specNo, quantity: 1000, dueOn: DUE }],
        });
        const [line] = order.lines;
        expect(line).toMatchObject({
          priceUnitCode: c.unit,
          price: c.at1000,
          lineValue: 1500,
        });

        // The customer's price list starts at the first order's price, per piece.
        expect(yield* bandsOf(customerCode)).toEqual([{ fromQty: 0, price: 1.5 }]);

        // A manual invoice line defaults to the price in the part's unit.
        const defaults = yield* invoices.manualInvoiceLineDefaults({
          customerCode,
          partId: line!.partId!,
          quantity: 500,
        });
        expect(defaults).toMatchObject({ priceUnitCode: c.unit, price: c.at500 });

        // Amending to 500 re-prices at the 500 break; a lot price is a fixed sum and stays.
        const amendPreview = yield* orders.previewOrderLineAmendment({
          lineId: line!.id,
          quantity: 500,
        });
        expect(amendPreview.repricedPrice).toBe(c.unit === "LOT" ? null : c.at500);
        const amended = yield* orders.amendOrderLine({
          lineId: line!.id,
          quantity: 500,
          priceOption: c.unit === "LOT" ? "keep" : "reprice",
          note: "ZZ cut",
          acceptBelowMinimum: true,
        });
        expect(amended.lines[0]).toMatchObject({
          price: c.unit === "LOT" ? c.at1000 : c.at500,
          lineValue: c.unit === "LOT" ? 1500 : 1000,
        });
      }),
    );
  }

  it.effect("writes a typed per-1,000 price into the price list per piece", () =>
    Effect.gen(function* () {
      const { entry } = yield* clients;
      const { customerCode, specNo } = yield* specIn("THO");
      const order = yield* entry.enterSalesOrder({
        customerCode,
        lines: [{ specNo, quantity: 800, price: 1700, priceReason: "ZZ agreed", dueOn: DUE }],
      });
      expect(order.lines[0]).toMatchObject({ price: 1700, lineValue: 1360 });
      expect(yield* bandsOf(customerCode)).toEqual([{ fromQty: 0, price: 1.7 }]);

      // With no quantity break, the repeat order is priced from that band, per 1,000 again.
      yield* withoutBreaks(specNo);
      const repeat = yield* entry.previewOrderLine({ specNo, versionNo: 1, quantity: 800 });
      expect(repeat).toMatchObject({ price: 1700, lineValue: 1360 });
    }),
  );

  it.effect(
    "charges a typed first price again when an item with no quantity break is repeated",
    () =>
      Effect.gen(function* () {
        const { orders } = yield* clients;
        /** An item sold per `unit`, first ordered at a typed price, then ordered again. */
        const orderTwice = (unit: string, quantity: number, price: number) =>
          Effect.gen(function* () {
            const { specNo } = yield* specIn(unit);
            const order = { specNo, quantity, dueOn: DUE };
            const first = yield* orders.createOrderFromSpec({
              ...order,
              price,
              priceReason: "ZZ agreed",
            });
            yield* withoutBreaks(specNo);
            const repeat = yield* orders.createOrderFromSpec(order);
            expect(repeat.line.priceSource).toBe("band");
            return [first, repeat].map((o) => [o.line.price, o.line.lineValue]);
          });
        expect(yield* orderTwice("EAC", 750, 1.85)).toEqual([
          [1.85, 1387.5],
          [1.85, 1387.5],
        ]);
        expect(yield* orderTwice("THO", 50_000, 87.65)).toEqual([
          [87.65, 4382.5],
          [87.65, 4382.5],
        ]);
        expect(yield* orderTwice("LOT", 7500, 1000)).toEqual([
          [1000, 1000],
          [1000, 1000],
        ]);
        expect(yield* orderTwice("LOT", 30_000, 1000)).toEqual([
          [1000, 1000],
          [1000, 1000],
        ]);
      }),
  );

  it.prop(
    "turns a line's price into a price per piece and back unchanged",
    [
      Schema.Literals([1, 100, 1000]),
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000_000 })),
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 900_000 })),
    ],
    ([per, digits, quantity]) => {
      // A line's price has 3 decimals; a lot's is a sum of money.
      const price = digits / 1000;
      expect(toUnitPrice(toPiecePrice(price, per, quantity), per, quantity)).toBe(price);
      const lot = digits / 100;
      expect(toUnitPrice(toPiecePrice(lot, 0, quantity), 0, quantity)).toBe(lot);
    },
  );

  it.effect("takes a price unit given on the line over the item's", () =>
    Effect.gen(function* () {
      const { orders } = yield* clients;
      const { specNo } = yield* specIn("EAC");
      const { line } = yield* orders.createOrderFromSpec({
        specNo,
        quantity: 1000,
        priceUnitCode: "THO",
        dueOn: DUE,
      });
      expect(line).toMatchObject({ priceUnitCode: "THO", price: 1500, lineValue: 1500 });
    }),
  );

  it.effect("owes nothing more on a lot line once part of it has shipped", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { entry, orders, reports } = yield* clients;
      const lot = yield* specIn("LOT");
      const each = yield* specIn("EAC");
      const lotOrder = yield* entry.enterSalesOrder({
        customerCode: lot.customerCode,
        lines: [{ specNo: lot.specNo, quantity: 1000, dueOn: DUE }],
      });
      const eachOrder = yield* entry.enterSalesOrder({
        customerCode: each.customerCode,
        lines: [{ specNo: each.specNo, quantity: 1000, dueOn: DUE }],
      });
      const ids = [lotOrder.lines[0]!.id, eachOrder.lines[0]!.id];

      const outstanding = () =>
        Effect.gen(function* () {
          const book = [
            ...(yield* orders.listSalesOrders({ customerCode: lot.customerCode })),
            ...(yield* orders.listSalesOrders({ customerCode: each.customerCode })),
          ];
          const report = yield* reports.outstandingOrdersReport({ dueFrom: DUE, dueTo: DUE });
          const valued = yield* sql<{ id: number; outstanding: number; late: number }>`
            SELECT l.id, ${sql.literal(OUTSTANDING_VALUE())}::float8 AS outstanding,
                   ${sql.literal(VALUE_TO_SHIP("200"))}::float8 AS late
            FROM sales_order_lines l WHERE l.id IN ${sql.in(ids)} ORDER BY l.id
          `;
          return [lotOrder, eachOrder].map((o, i) => ({
            book: book.find((b) => b.orderNo === o.orderNo)?.outstandingValue,
            report: report.find((r) => r.orderNo === o.orderNo)?.outstandingValue,
            fragment: valued[i]?.outstanding,
            late: valued[i]?.late,
          }));
        });

      // Nothing shipped: both owe their whole value; 200 of each is worth its share or the lot.
      expect(yield* outstanding()).toEqual([
        { book: 1500, report: 1500, fragment: 1500, late: 1500 },
        { book: 1500, report: 1500, fragment: 1500, late: 300 },
      ]);

      // 600 of each shipped: the lot was billed whole on that first despatch.
      yield* sql`UPDATE sales_order_lines SET despatched_qty = 600 WHERE id IN ${sql.in(ids)}`;
      expect(yield* outstanding()).toEqual([
        { book: 0, report: 0, fragment: 0, late: 0 },
        { book: 600, report: 600, fragment: 600, late: 300 },
      ]);
    }).pipe(Effect.orDie),
  );
});
