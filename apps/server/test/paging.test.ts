import { describe, expect, layer, it as test } from "@effect/vitest";
import {
  CustomerRpcs,
  type IsoDate,
  ProductionRpcs,
  PurchasingRpcs,
  ReferenceRpcs,
  SalesOrderRpcs,
  SpecRpcs,
  StockRpcs,
  SupplierRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { CustomerHandlers } from "../src/customers/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { ReferenceHandlers } from "../src/reference/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { decodeCursor, encodeCursor } from "../src/shared/Paging.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { SupplierHandlers } from "../src/suppliers/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

const day = (s: string) => s as IsoDate;

/** Every page of a `page*` RPC, following `next` until the last. */
const allPages = <Row, E, R>(
  page: (
    after: string | undefined,
  ) => Effect.Effect<{ rows: ReadonlyArray<Row>; next: string | null }, E, R>,
) =>
  Effect.gen(function* () {
    const rows: Array<Row> = [];
    const sizes: Array<number> = [];
    let after: string | undefined;
    for (let i = 0; i < 50; i++) {
      const result = yield* page(after);
      rows.push(...result.rows);
      sizes.push(result.rows.length);
      if (result.next === null) break;
      after = result.next;
    }
    return { rows, sizes };
  });

describe("cursors", () => {
  test("round-trip keys and offsets, and ignore what this server did not write", () => {
    const keys = { k: ["2033-02-01", 42, "ZZ Café"] };
    expect(decodeCursor(encodeCursor(keys))).toEqual(keys);
    expect(decodeCursor(encodeCursor({ o: 300 }))).toEqual({ o: 300 });
    expect(decodeCursor("not a cursor")).toBeUndefined();
    expect(decodeCursor(undefined)).toBeUndefined();
  });
});

const TestLive = testLayer(
  Layer.mergeAll(
    SalesOrderHandlers,
    CustomerHandlers,
    SpecHandlers,
    PurchasingHandlers,
    StockHandlers,
    SupplierHandlers,
    ProductionHandlers,
    ReferenceHandlers,
  ),
);

layer(TestLive)("paged lists", (it) => {
  it.effect("pages the order book past any cap, with search, filters and sort", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SalesOrderRpcs);
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      // Seven orders over four days, so several share a date.
      const dates = [
        "2033-02-01",
        "2033-02-01",
        "2033-02-02",
        "2033-02-03",
        "2033-02-03",
        "2033-02-03",
        "2033-02-04",
      ];
      const placed: Array<number> = [];
      for (const [i, date] of dates.entries()) {
        const { order } = yield* client.createOrderFromSpec({
          specNo: spec.specNo,
          quantity: 1000,
          dueOn: day("2033-03-04"),
          customerPo: `ZZPO-${i}`,
          orderDate: day(date),
        });
        placed.push(order.orderNo);
      }
      const newestFirst = [...placed].sort((a, b) => {
        const byDate = dates[placed.indexOf(b)]!.localeCompare(dates[placed.indexOf(a)]!);
        return byDate !== 0 ? byDate : b - a;
      });

      // Pages of two: every order once, newest first, and the last page says so.
      const { rows, sizes } = yield* allPages((after) =>
        client.pageSalesOrders({ customerCode, limit: 2, ...(after ? { after } : {}) }),
      );
      expect(rows.map((o) => o.orderNo)).toEqual(newestFirst);
      expect(sizes).toEqual([2, 2, 2, 1]);

      // Sorted by order number, ascending.
      const byNo = yield* allPages((after) =>
        client.pageSalesOrders({
          customerCode,
          limit: 3,
          sort: { by: "orderNo", desc: false },
          ...(after ? { after } : {}),
        }),
      );
      expect(byNo.rows.map((o) => o.orderNo)).toEqual([...placed].sort((a, b) => a - b));

      // Search and a status filter run on the server.
      const found = yield* client.pageSalesOrders({ customerCode, search: "zzpo-3" });
      expect(found.rows.map((o) => o.orderNo)).toEqual([placed[3]]);
      expect(found.next).toBeNull();
      const cancelled = yield* client.pageSalesOrders({ customerCode, statuses: ["cancelled"] });
      expect(cancelled.rows).toEqual([]);
      const notSent = yield* client.pageSalesOrders({
        customerCode,
        acknowledgements: ["not_sent"],
        limit: 500,
      });
      expect(notSent.rows).toHaveLength(dates.length);

      // An order placed while paging neither repeats a row nor pushes one past the cursor.
      const first = yield* client.pageSalesOrders({ customerCode, limit: 3 });
      yield* client.createOrderFromSpec({
        specNo: spec.specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
        orderDate: day("2033-02-05"),
      });
      const second = yield* client.pageSalesOrders({ customerCode, limit: 3, after: first.next! });
      expect([...first.rows, ...second.rows].map((o) => o.orderNo)).toEqual(
        newestFirst.slice(0, 6),
      );

      // Prices are blanked on a page as on the list.
      const blank = yield* client
        .pageSalesOrders({ customerCode, limit: 1 })
        .pipe(asRoles(["readonly"]));
      expect(blank.rows[0]).toMatchObject({ orderValue: null, outstandingValue: null });
    }),
  );

  it.effect("pages customers by any sort, with the list's filters on the server", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const tag = zz("N");
      const names = ["Delta", "alpha", "Charlie", "Bravo", "Echo"];
      const codes: Array<string> = [];
      for (const name of names) {
        codes.push(yield* fixtures.customer(zz("C"), { name: `${tag} ${name}` }));
      }
      yield* sql`UPDATE customers SET account_type = 'prospect' WHERE code = ${codes[0]!}`;

      const byName = yield* allPages((after) =>
        client.pageCustomers({
          search: tag,
          limit: 2,
          sort: { by: "name", desc: false },
          ...(after ? { after } : {}),
        }),
      );
      // Capitals or not, the same letter sorts together.
      expect(byName.rows.map((c) => c.name)).toEqual(
        ["alpha", "Bravo", "Charlie", "Delta", "Echo"].map((name) => `${tag} ${name}`),
      );
      expect(byName.sizes).toEqual([2, 2, 1]);

      const byNewest = yield* allPages((after) =>
        client.pageCustomers({ search: tag, limit: 3, ...(after ? { after } : {}) }),
      );
      expect(new Set(byNewest.rows.map((c) => c.code))).toEqual(new Set(codes));
      // The prospects imported last don't bury the customers.
      expect(byNewest.rows.at(-1)?.code).toBe(codes[0]);
      yield* sql`UPDATE customers SET created_at = now() + interval '1 day'
                 WHERE code = ${codes[0]!}`;
      const newProspect = yield* client.pageCustomers({ search: tag });
      expect(newProspect.rows.at(-1)?.code).toBe(codes[0]);

      const prospects = yield* client.pageCustomers({ search: tag, accountTypes: ["prospect"] });
      expect(prospects.rows.map((c) => c.code)).toEqual([codes[0]]);

      const summary = yield* client.customerListSummary({});
      expect(summary.newByMonth).toHaveLength(12);
      // This month is compared with as many days of last month: its 1st counts from the first day
      // on, its last day only once this month has had as many.
      yield* sql`UPDATE customers SET created_at = date_trunc('month', now()) - interval '1 month'
                 WHERE code = ${codes[1]!}`;
      yield* sql`UPDATE customers SET created_at = date_trunc('month', now()) - interval '1 hour'
                 WHERE code = ${codes[2]!}`;
      const [days] = yield* sql<{ expected: number }>`
        SELECT count(*)::int AS expected FROM customers
        WHERE to_char(created_at, 'YYYY-MM')
                = to_char(date_trunc('month', now()) - interval '1 day', 'YYYY-MM')
          AND to_char(created_at, 'DD') <= to_char(now(), 'DD')
      `;
      const compared = yield* client.customerListSummary({});
      expect(compared.newLastMonthToDate).toBe(days!.expected);
      expect(compared.newLastMonthToDate).toBeGreaterThanOrEqual(1);
      expect(summary.prospects).toBeGreaterThanOrEqual(1);
    }),
  );

  // The dashboard's "On stop" panel used to load every account and pick these in the browser.
  it.effect("lists active customers on stop as filtering the whole list does", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const tag = zz("N");
      const account = (creditStatus: string, inactive: boolean, createdAt: string) =>
        Effect.gen(function* () {
          const code = yield* fixtures.customer(zz("C"), { name: `${tag} Co` });
          yield* sql`
            UPDATE customers SET credit_status = ${creditStatus}, inactive = ${inactive},
                                 created_at = ${createdAt}::timestamptz
            WHERE code = ${code}
          `;
          return code;
        });
      const oldest = yield* account("on_stop", false, "2001-02-01T10:00:00Z");
      const inactive = yield* account("on_stop", true, "2001-02-02T10:00:00Z");
      yield* account("clear", false, "2001-02-03T09:00:00Z");
      const refer = yield* account("refer", false, "2001-02-04T10:00:00Z");
      const newest = yield* account("on_stop", false, "2001-02-05T10:00:00Z");
      // Two made at the same moment go by code, last first, like the rest of the list.
      const tied = [
        yield* account("on_stop", false, "2001-02-03T10:00:00Z"),
        yield* account("on_stop", false, "2001-02-03T10:00:00Z"),
      ]
        .sort()
        .reverse();

      const onStop = yield* allPages((after) =>
        client.pageCustomers({
          search: tag,
          creditStatuses: ["on_stop"],
          inactive: false,
          limit: 2,
          ...(after ? { after } : {}),
        }),
      );
      expect(onStop.rows.map((c) => c.code)).toEqual([newest, ...tied, oldest]);
      expect(onStop.sizes).toEqual([2, 2]);

      const either = yield* client.pageCustomers({
        search: tag,
        creditStatuses: ["on_stop", "refer"],
      });
      expect(either.rows.map((c) => c.code)).toEqual([newest, refer, ...tied, inactive, oldest]);
    }),
  );

  it.effect(
    "finds customers by street and city, and sorts them by city, blanks last both ways",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(CustomerRpcs);
        const tag = zz("N");
        const place = (city: string, street: string, region: string) =>
          Effect.gen(function* () {
            const code = yield* fixtures.customer(zz("C"), { name: `${tag} Co` });
            yield* sql`
            UPDATE customers SET city = ${city}, region = ${region},
                                 address_lines = ${street === "" ? [] : [street]}
            WHERE code = ${code}
          `;
            return code;
          });
        const nowhere = yield* place("", "", "");
        const zedton = yield* place("ZZ Zedton", `7 ${tag}x Road`, "AB");
        const alphaville = yield* place(`ZZ Alphaville ${tag}y`, "9 ZZ Street", "ON");

        const byCity = (desc: boolean) =>
          allPages((after) =>
            client.pageCustomers({
              search: tag,
              limit: 1,
              sort: { by: "city", desc },
              ...(after ? { after } : {}),
            }),
          ).pipe(Effect.map(({ rows }) => rows.map((c) => c.code)));
        expect(yield* byCity(false)).toEqual([alphaville, zedton, nowhere]);
        expect(yield* byCity(true)).toEqual([zedton, alphaville, nowhere]);

        const found = (search: string) =>
          client.pageCustomers({ search }).pipe(Effect.map((page) => page.rows.map((c) => c.code)));
        expect(yield* found(`${tag}x road`)).toEqual([zedton]);
        expect(yield* found(`alphaville ${tag}y`)).toEqual([alphaville]);
        // Typed as it is read: street, city and province.
        expect(yield* found(`${tag}x road zz zedton ab`)).toEqual([zedton]);
      }),
  );

  it.effect("finds orders, items, jobs and purchase orders by the account's name or code", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const tag = zz("N");
      const customerCode = yield* fixtures.customer(zz("C"), { name: `${tag} Boxworks` });
      const spec = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
      const { order } = yield* orders.createOrderFromSpec({
        specNo: spec.specNo,
        quantity: 1000,
        dueOn: day("2033-03-04"),
      });
      const job = yield* production.createStockWorksOrder({
        partId,
        quantity: 100,
        dueOn: day("2033-03-01"),
      });
      const supplierCode = yield* fixtures.supplier();
      yield* sql`UPDATE suppliers SET name = ${`${tag} Mill`} WHERE code = ${supplierCode}`;
      const po = yield* purchasing.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ tape", quantity: 10, price: 4 }],
      });

      // Part of the name in any case, or part of the code.
      for (const search of [`${tag.toLowerCase()} box`, customerCode.slice(2).toLowerCase()]) {
        const found = yield* orders.pageSalesOrders({ search });
        expect(found.rows.map((o) => o.orderNo)).toEqual([order.orderNo]);
        const items = yield* specs.pageSpecs({ search });
        expect(items.rows.map((s) => s.specNo)).toEqual([spec.specNo]);
        const jobs = yield* production.pageWorksOrders({ search, limit: 500 });
        expect(jobs.rows.map((j) => j.woNo)).toContain(job.woNo);
      }
      for (const search of [`${tag.toLowerCase()} mill`, supplierCode.slice(2).toLowerCase()]) {
        const found = yield* purchasing.pagePurchaseOrders({ search });
        expect(found.rows.map((p) => p.poNo)).toEqual([po.poNo]);
      }

      // A name the account does not have finds nothing.
      const none = `${tag} Nowhere`;
      expect((yield* orders.pageSalesOrders({ search: none })).rows).toEqual([]);
      expect((yield* specs.pageSpecs({ search: none })).rows).toEqual([]);
      expect((yield* production.pageWorksOrders({ search: none })).rows).toEqual([]);
      expect((yield* purchasing.pagePurchaseOrders({ search: none })).rows).toEqual([]);
    }),
  );

  it.effect("pages specs, purchase orders and parts", () =>
    Effect.gen(function* () {
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const suppliers = yield* RpcTest.makeClient(SupplierRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const customerCode = yield* fixtures.customer();
      const made = [
        yield* fixtures.spec(customerCode),
        yield* fixtures.spec(customerCode),
        yield* fixtures.spec(customerCode),
      ];
      const pagedSpecs = yield* allPages((after) =>
        specs.pageSpecs({ customerCode, limit: 2, ...(after ? { after } : {}) }),
      );
      expect(new Set(pagedSpecs.rows.map((s) => s.specNo))).toEqual(
        new Set(made.map((s) => s.specNo)),
      );
      expect(pagedSpecs.rows).toHaveLength(3);

      // Parts page by offset: every part once, and the last page says there is no more.
      for (const spec of made) yield* fixtures.finishedPart(spec.specVersionId, customerCode);
      const parts = yield* allPages((after) =>
        stock.pageParts({ customerCode, limit: 2, ...(after ? { after } : {}) }),
      );
      expect(parts.rows).toHaveLength(3);
      expect(new Set(parts.rows.map((p) => p.id)).size).toBe(3);

      // Suppliers and jobs page by offset too.
      const supplierCode = yield* fixtures.supplier();
      const bySearch = yield* allPages((after) =>
        suppliers.pageSuppliers({ search: supplierCode, limit: 1, ...(after ? { after } : {}) }),
      );
      expect(bySearch.rows.map((s) => s.code)).toEqual([supplierCode]);
      const [part] = parts.rows;
      const jobs: Array<number> = [];
      for (let i = 0; i < 3; i++) {
        const job = yield* production.createStockWorksOrder({
          partId: part!.id,
          quantity: 100,
          dueOn: day("2033-03-01"),
        });
        jobs.push(job.woNo);
      }
      const pagedJobs = yield* allPages((after) =>
        production.pageWorksOrders({
          search: part!.partNo,
          limit: 2,
          ...(after ? { after } : {}),
        }),
      );
      expect(pagedJobs.sizes).toEqual([2, 1]);
      expect(new Set(pagedJobs.rows.map((j) => j.woNo))).toEqual(new Set(jobs));

      const placed: Array<number> = [];
      for (let i = 0; i < 3; i++) {
        const po = yield* purchasing.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [{ description: "ZZ tape", quantity: 10, price: 4 }],
        });
        placed.push(po.poNo);
      }
      const pos = yield* allPages((after) =>
        purchasing.pagePurchaseOrders({ supplierCode, limit: 2, ...(after ? { after } : {}) }),
      );
      expect(pos.rows.map((po) => po.poNo)).toEqual([...placed].sort((a, b) => b - a));
      const open = yield* purchasing.pagePurchaseOrders({ supplierCode, statuses: ["open"] });
      expect(open.rows).toHaveLength(3);
      const received = yield* purchasing.pagePurchaseOrders({
        supplierCode,
        statuses: ["part_received"],
      });
      expect(received.rows).toEqual([]);
      const found = yield* purchasing.pagePurchaseOrders({ search: String(placed[1]) });
      expect(found.rows.map((po) => po.poNo)).toContain(placed[1]);
      const lines = yield* allPages((after) =>
        purchasing.pagePurchaseOrderLines({
          supplierCode,
          outstandingOnly: true,
          limit: 2,
          ...(after ? { after } : {}),
        }),
      );
      expect(lines.rows).toHaveLength(3);
    }),
  );

  // Screens that used to stop at 200 or 500 rows without the rest being reachable.
  it.effect("pages samples, customer prices, stock movements and pallets", () =>
    Effect.gen(function* () {
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
      for (let i = 0; i < 3; i++) {
        yield* specs.createSpecSample({ specNo: spec.specNo, quantity: i + 1 });
        yield* stock.adjustStock({ partId, quantityDelta: 10 + i, reasonText: "ZZ found" });
      }

      const samples = yield* allPages((after) =>
        specs.pageSpecSamples({ customerCode, limit: 2, ...(after ? { after } : {}) }),
      );
      expect(samples.sizes).toEqual([2, 1]);
      expect(new Set(samples.rows.map((s) => s.quantity))).toEqual(new Set([1, 2, 3]));

      const movements = yield* allPages((after) =>
        stock.pageStockMovements({ partId, limit: 2, ...(after ? { after } : {}) }),
      );
      expect(movements.sizes).toEqual([2, 1]);
      expect(movements.rows.map((m) => m.quantityDelta)).toEqual([12, 11, 10]);

      // By the day it happened, not the order keyed: one dated back goes under the others.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE stock_movements SET moved_on = moved_on - 3
                 WHERE part_id = ${partId} AND quantity_delta = 12`;
      for (const [oldestFirst, order] of [
        [false, [11, 10, 12]],
        [true, [12, 10, 11]],
      ] as const) {
        const byDay = yield* allPages((after) =>
          stock.pageStockMovements({ partId, oldestFirst, limit: 2, ...(after ? { after } : {}) }),
        );
        expect(byDay.rows.map((m) => m.quantityDelta)).toEqual(order);
      }

      const pallets = yield* allPages((after) =>
        stock.pagePallets({ partId, limit: 2, ...(after ? { after } : {}) }),
      );
      expect(pallets.sizes).toEqual([2, 1]);
      expect(new Set(pallets.rows.map((p) => p.id)).size).toBe(3);

      // Other tests add pallets at the same time, so only what these three guarantee.
      const counts = yield* stock.openPalletCounts();
      expect(counts.open).toBeGreaterThanOrEqual(3);
      expect(counts.allocated).toBeLessThanOrEqual(counts.open - 3);

      // Costs are blanked on a page as on the list.
      const blank = yield* stock
        .pageStockMovements({ partId, limit: 1 })
        .pipe(asRoles(["readonly"]));
      expect(blank.rows[0]).toMatchObject({ unitCost: null });
    }),
  );

  it.effect("lists every code of a table unless asked for a few", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(ReferenceRpcs);
      // Nothing another test adds starts with it.
      const tag = "ZZ-510";
      yield* sql`
        INSERT INTO reference_codes (kind, code, description)
        SELECT 'location', ${tag} || lpad(n::text, 4, '0'), 'ZZ rack'
        FROM generate_series(1, 510) n
      `;
      const all = yield* client.listReferenceCodes({ kind: "location" });
      expect(all.filter((c) => c.code.startsWith(tag))).toHaveLength(510);
      expect(yield* client.listReferenceCodes({ kind: "location", limit: 5 })).toHaveLength(5);
      yield* sql`DELETE FROM reference_codes WHERE kind = 'location' AND code LIKE ${`${tag}%`}`;
    }),
  );
});
