import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { OrderEntryHandlers, SalesOrderHandlers } from "../src/sales/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, layer, rpc, sql, testLayer, zz } from "./support.ts";

/**
 * Lines for one item on an order share its price break (docs/departures.md, "A price break is
 * set by the item's whole quantity on the order"): one line per depot is priced as one line for
 * them all, and a change to one re-prices the others when staff say so.
 */

const DUE = "2034-07-15" as IsoDate;

/**
 * An item with breaks 500 at 2.00 and 1,000 at 1.50, ordered before at 3.00 from the customer's
 * price list, and a depot. The list prices any quantity that is not a break.
 */
const setup = Effect.gen(function* () {
  const customerCode = yield* fixtures.customer(zz("C"), { name: "ZZ Split deliveries" });
  const { specNo } = yield* fixtures.spec(customerCode, { machines: [yield* fixtures.machine()] });
  const { line } = yield* rpc.createOrderFromSpec({ specNo, quantity: 1000, dueOn: DUE });
  yield* rpc.setCustomerPriceBands({
    customerCode,
    partId: line.partId,
    bands: [{ fromQty: 0, priceEach: 3 }],
    reason: "ZZ bands",
  });
  const [depot] = yield* sql<{ id: number }>`
    INSERT INTO delivery_addresses (customer_code, number, name)
    VALUES (${customerCode}, 2, 'ZZ depot 2') RETURNING id
  `;
  return { customerCode, specNo, depot: depot!.id };
});

const pricesOf = (order: {
  readonly lines: ReadonlyArray<{ readonly quantity: number; readonly price: number | null }>;
}) => order.lines.map((l) => [l.quantity, l.price]);

layer(testLayer(Layer.mergeAll(OrderEntryHandlers, SalesOrderHandlers, SpecHandlers)))(
  "lines for one item share its price break",
  (it) => {
    it("prices one line per depot at the break for them all", function* () {
      const { customerCode, specNo, depot } = yield* setup;
      // The minimum of the 1,000 break is met by the two lines together, not by either.
      yield* rpc.setSpecMinOrderValues({
        specNo,
        minimums: [
          { quantity: 500, minOrderValue: null },
          { quantity: 1000, minOrderValue: 1400 },
        ],
      });
      const ask = { specNo, versionNo: 1, quantity: 600 };
      expect((yield* rpc.previewOrderLine(ask)).proposed?.price).toBe(3);
      const preview = yield* rpc.previewOrderLine({ ...ask, otherQuantity: 400 });
      expect(preview).toMatchObject({
        orderQuantity: 1000,
        proposed: { source: "break", fromQuantity: 1000, price: 1.5 },
        lineValue: 900,
        orderQuantityValue: 1500,
        belowMinimum: false,
        otherLines: [],
      });

      const order = yield* rpc.enterSalesOrder({
        customerCode,
        lines: [
          { specNo, quantity: 600, dueOn: DUE },
          { specNo, quantity: 400, dueOn: DUE, deliveryAddressId: depot },
        ],
      });
      expect(pricesOf(order)).toEqual([
        [600, 1.5],
        [400, 1.5],
      ]);
      // Each has a job of its own, so each is costed at its own run.
      expect(order.lines.map((l) => l.costPrice)).toEqual([1.3, 1.3]);
    });

    it("never prices a line above its own break", function* () {
      const { customerCode, specNo } = yield* setup;
      // Nothing was quoted for 1,500, and the price list is dearer than either break.
      const order = yield* rpc.enterSalesOrder({
        customerCode,
        lines: [
          { specNo, quantity: 1000, dueOn: DUE },
          { specNo, quantity: 500, dueOn: DUE },
        ],
      });
      expect(pricesOf(order)).toEqual([
        [1000, 1.5],
        [500, 2],
      ]);
    });

    it("re-prices the other lines when one is amended, as staff choose", function* () {
      const { customerCode, specNo } = yield* setup;
      const { lines } = yield* rpc.enterSalesOrder({
        customerCode,
        lines: [
          { specNo, quantity: 600, dueOn: DUE },
          { specNo, quantity: 400, dueOn: DUE },
        ],
      });
      const [first, second] = [lines[0]!, lines[1]!];

      const cut = { lineId: first.id, quantity: 100 };
      const preview = yield* rpc.previewOrderLineAmendment(cut);
      expect(preview).toMatchObject({ orderQuantity: 500, repricedPrice: 2 });
      expect(preview.otherLines).toMatchObject([
        { lineId: second.id, lineNo: 2, quantity: 400, price: 1.5, newPrice: 2 },
      ]);
      const repriced = yield* rpc.amendOrderLine({ ...cut, priceOption: "reprice" });
      expect(pricesOf(repriced)).toEqual([
        [100, 2],
        [400, 2],
      ]);
      expect(repriced.amendments.find((a) => a.lineId === second.id)).toMatchObject({
        oldQuantity: 400,
        newQuantity: 400,
        oldPrice: 1.5,
        newPrice: 2,
        priceOption: "reprice",
        note: "The order now takes 500 of the item",
      });

      // Kept, nothing else moves; the others alone can be re-priced too.
      const kept = yield* rpc.amendOrderLine({ lineId: first.id, quantity: 200 });
      expect(pricesOf(kept)).toEqual([
        [200, 2],
        [400, 2],
      ]);
      const others = yield* rpc.amendOrderLine({
        lineId: first.id,
        quantity: 600,
        repriceOtherLines: true,
      });
      expect(pricesOf(others)).toEqual([
        [600, 2],
        [400, 1.5],
      ]);
    });

    it("re-prices what is left when a line is cancelled, but not a typed price", function* () {
      const { customerCode, specNo } = yield* setup;
      const enter = rpc
        .enterSalesOrder({
          customerCode,
          lines: [
            { specNo, quantity: 500, dueOn: DUE },
            { specNo, quantity: 300, dueOn: DUE },
            { specNo, quantity: 200, price: 1.7, dueOn: DUE },
          ],
        })
        .pipe(Effect.map((order) => order.lines));
      const lines = yield* enter;
      expect(lines.map((l) => l.price)).toEqual([1.5, 1.5, 1.7]);
      const lineId = lines[0]!.id;
      const preview = yield* rpc.previewOrderLineAmendment({ lineId, cancel: true });
      expect(preview.otherLines).toMatchObject([{ lineNo: 2, price: 1.5, newPrice: 2 }]);
      yield* rpc.cancelOrderLine({ lineId, repriceOtherLines: true });
      const left = yield* rpc.getSalesOrder({ orderNo: lines[0]!.orderNo });
      expect(left.lines.map((l) => [l.status, l.price])).toEqual([
        ["cancelled", 1.5],
        ["open", 2],
        ["open", 1.7],
      ]);

      // Not asked for, the price the customer was given stands.
      const again = yield* enter;
      yield* rpc.cancelOrderLine({ lineId: again[0]!.id });
      const kept = yield* rpc.getSalesOrder({ orderNo: again[0]!.orderNo });
      expect(kept.lines.map((l) => l.price)).toEqual([1.5, 1.5, 1.7]);
    });

    it("counts what the order already takes when a line is added", function* () {
      const { customerCode, specNo } = yield* setup;
      const line = { specNo, quantity: 500, dueOn: DUE };
      const enter = rpc.enterSalesOrder({ customerCode, lines: [line] });
      const { orderNo, lines } = yield* enter;
      const preview = yield* rpc.previewOrderLine({
        specNo,
        versionNo: 1,
        quantity: 500,
        orderNo,
      });
      expect(preview).toMatchObject({ orderQuantity: 1000, proposed: { price: 1.5 } });
      expect(preview.otherLines).toMatchObject([
        { lineId: lines[0]!.id, lineNo: 1, price: 2, newPrice: 1.5 },
      ]);
      const both = yield* rpc.addSalesOrderLines({
        orderNo,
        lines: [line],
        repriceOtherLines: true,
      });
      expect(pricesOf(both)).toEqual([
        [500, 1.5],
        [500, 1.5],
      ]);

      const other = yield* enter;
      const kept = yield* rpc.addSalesOrderLines({ orderNo: other.orderNo, lines: [line] });
      expect(pricesOf(kept)).toEqual([
        [500, 2],
        [500, 1.5],
      ]);
    });
  },
);
