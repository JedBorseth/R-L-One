import { expect, layer } from "@effect/vitest";
import { type IsoDate, type SalesOrderLine, SalesOrderRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { asRoles, fixtures, testLayer } from "./support.ts";

/**
 * Customer Order History By Spec (PCKe010): the item page's Order history reads every order
 * line of the item with `pageOrderLines`, a page at a time, so an item ordered more often than
 * one list holds still shows its newest orders. Each line carries what the panel shows: who
 * ordered it, its selling price and its cost each.
 */

const day = (s: string) => s as IsoDate;

/** The item's lines are due on these days, in this order: Monday to Friday. */
const DUE = ["2033-03-07", "2033-03-08", "2033-03-09", "2033-03-10", "2033-03-11"].map(day);

layer(testLayer(SalesOrderHandlers))("an item's order history", (it) => {
  it.effect("pages every order line of the item, each with its customer, price and cost", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const customerCode = yield* fixtures.customer();
      const machine = yield* fixtures.machine();
      const item = yield* fixtures.spec(customerCode, { machines: [machine] });
      const other = yield* fixtures.spec(customerCode, { machines: [machine] });

      // Five orders of the item, 1,000 at 1.50 and 500 at 2.00 in turn, and one of another item.
      const placed: Array<number> = [];
      for (const [n, dueOn] of DUE.entries()) {
        const { line } = yield* client.createOrderFromSpec({
          specNo: item.specNo,
          quantity: n % 2 === 0 ? 1000 : 500,
          price: n % 2 === 0 ? 1.5 : 2,
          dueOn,
        });
        placed.push(line.id);
      }
      yield* client.createOrderFromSpec({
        specNo: other.specNo,
        quantity: 1000,
        price: 1.5,
        dueOn: day("2033-03-08"),
      });

      // Two at a time: every line of the item once, and none of the other item's.
      const lines: Array<SalesOrderLine> = [];
      const sizes: Array<number> = [];
      let after: string | undefined;
      for (;;) {
        const page = yield* client.pageOrderLines({
          specNo: item.specNo,
          limit: 2,
          ...(after ? { after } : {}),
        });
        lines.push(...page.rows);
        sizes.push(page.rows.length);
        if (page.next === null) break;
        after = page.next;
      }
      expect(sizes).toEqual([2, 2, 1]);
      expect(lines.map((l) => l.id)).toEqual(placed);
      expect(lines.every((l) => l.specNo === item.specNo)).toBe(true);
      expect(lines.every((l) => l.customerCode === customerCode)).toBe(true);
      // What one unit sold for and cost, per line: 1,000 cost 1.00 each, 500 cost 1.30.
      expect(lines.map((l) => [l.quantity, l.price, l.costPrice, l.lineValue])).toEqual([
        [1000, 1.5, 1, 1500],
        [500, 2, 1.3, 1000],
        [1000, 1.5, 1, 1500],
        [500, 2, 1.3, 1000],
        [1000, 1.5, 1, 1500],
      ]);

      // The capped list stops at its limit and keeps the earliest due: the newest are lost.
      const capped = yield* client.listOrderLines({ specNo: item.specNo, limit: 2 });
      expect(capped.map((l) => l.id)).toEqual(placed.slice(0, 2));

      // Sales see each line's price but not its cost.
      const sales = yield* client
        .pageOrderLines({ specNo: item.specNo, limit: 500 })
        .pipe(asRoles(["sales"]));
      expect(sales.next).toBeNull();
      expect(sales.rows).toHaveLength(5);
      expect(sales.rows[0]).toMatchObject({ price: 1.5, lineValue: 1500, costPrice: null });
    }),
  );
});
