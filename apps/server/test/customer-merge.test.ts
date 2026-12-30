import { expect, layer } from "@effect/vitest";
import { type CustomerCode, type IsoDate, RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { HANDLED, MOVED_TABLES } from "../src/customers/CustomerMerge.ts";
import { RpcHandlers } from "../src/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/** Merging a duplicate customer into another (docs/departures.md, "Duplicate customers are merged"). */

const makeClient = RpcTest.makeClient(RlOneRpcs);
type Client = Effect.Success<typeof makeClient>;

const customer = (fields: { name?: string; city?: string } = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const code = (yield* fixtures.customer(zz("M"), {
      name: fields.name ?? "ZZ Merge Co",
    })) as CustomerCode;
    yield* sql`
      UPDATE customers SET address_lines = ARRAY['1 ZZ Road'], city = ${fields.city ?? "ZZ Town"}
      WHERE code = ${code}
    `;
    return code;
  });

const orderFor = (client: Client, customerCode: string) =>
  Effect.gen(function* () {
    const { specNo } = yield* fixtures.spec(customerCode, {
      machines: [yield* fixtures.machine()],
    });
    const { order, line } = yield* client.createOrderFromSpec({
      specNo: specNo as never,
      quantity: 1000,
      dueOn: "2034-03-01" as IsoDate,
    });
    return { orderNo: order.orderNo, partId: line.partId, specNo };
  });

layer(testLayer(RpcHandlers), { timeout: 60_000 })("merging customers", (it) => {
  it.effect("deals with every table that names a customer", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rows = yield* sql<{ name: string }>`
        SELECT DISTINCT name FROM (
          SELECT conrelid::regclass::text AS name FROM pg_constraint
          WHERE contype = 'f' AND confrelid = 'customers'::regclass
          UNION ALL
          SELECT c.relname FROM pg_attribute a
          JOIN pg_class c ON c.oid = a.attrelid AND c.relkind IN ('r', 'p')
          WHERE c.relnamespace = 'public'::regnamespace AND a.attname = 'customer_code'
            AND NOT a.attisdropped
        ) t ORDER BY name
      `;
      expect(
        rows.map((r) => r.name),
        "say in CustomerMerge.ts what a merge does with this table",
      ).toEqual([...MOVED_TABLES, ...HANDLED].sort());
    }),
  );

  it.effect("moves a duplicate's records, and keeps it on file pointing at the survivor", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const sql = yield* SqlClient.SqlClient;
      const from = yield* customer({ name: "ZZ Twice Ltd", city: "ZZ Old Town" });
      const into = yield* customer({ name: "ZZ Twice Limited" });
      yield* sql`UPDATE customers SET item_prefix = NULL WHERE code IN (${from}, ${into})`;

      const old = yield* orderFor(client, from);
      const kept = yield* orderFor(client, into);
      yield* client.createContact({ customerCode: from, surname: "ZZ Smith" });
      const first = yield* client.createDeliveryAddress({ customerCode: from, name: "ZZ Dock A" });
      const own = yield* client.createDeliveryAddress({ customerCode: into, name: "ZZ Dock B" });
      yield* client.addComment({
        kind: "customer",
        key: from,
        body: "ZZ said hello",
        mentions: [],
      });
      const quote = yield* client.createQuote({
        quoteType: "custom",
        customerCode: from,
        inputs: { columns: { mode: "qty", values: [1000] }, unitCost: 1, gpPct: 50 },
      });
      yield* client.createQuoteRequest({ customerCode: from, title: "ZZ tray" });
      // One line goes to the account's own address whatever its order says.
      yield* sql`UPDATE sales_order_lines SET own_ship_to = true WHERE order_no = ${old.orderNo}`;
      // Both price one shared part; the duplicate also prices another. Entering the orders made
      // each customer's own price already.
      yield* sql`
        INSERT INTO customer_prices (customer_code, part_id, description)
        VALUES (${from}, ${old.partId}, 'ZZ 1'), (${from}, ${kept.partId}, 'ZZ 2'),
               (${into}, ${kept.partId}, 'ZZ 3')
        ON CONFLICT ON CONSTRAINT customer_prices_list_key
        DO UPDATE SET description = excluded.description
      `;

      // Both prefer a board supplier for one grade; the duplicate has another grade's as well.
      const mill = yield* fixtures.supplier();
      const [shared, alone] = (yield* sql<{ id: number }>`
        INSERT INTO materials (grade, description)
        VALUES (${zz("G")}, 'ZZ board'), (${zz("G")}, 'ZZ board') RETURNING id
      `).map((m) => m.id) as [number, number];
      yield* sql`
        INSERT INTO board_supplier_rules (material_id, supplier_code, customer_code, notes)
        VALUES (${shared}, ${mill}, ${from}, 'ZZ theirs'), (${shared}, ${mill}, ${into}, 'ZZ kept'),
               (${alone}, ${mill}, ${from}, 'ZZ moved')
      `;

      const preview = yield* client.previewCustomerMerge({ code: from, intoCode: into });
      expect(preview.refusals).toEqual([]);
      expect(preview.intoName).toBe("ZZ Twice Limited");
      expect(preview.pricesKept).toBe(1);
      expect(Object.fromEntries(preview.moves.map((m) => [m.what, m.count]))).toEqual({
        orders: 1,
        quotes: 1,
        quoteRequests: 1,
        items: 1,
        contacts: 1,
        addresses: 1,
      });

      const merged = yield* client.mergeCustomers({ code: from, intoCode: into });
      expect(merged.code).toBe(into);
      expect(merged.name).toBe("ZZ Twice Limited");
      expect(merged.mergedFrom).toEqual([from]);

      const orders = yield* client.listSalesOrders({ customerCode: into });
      expect(orders.map((o) => o.orderNo).sort()).toEqual([old.orderNo, kept.orderNo].sort());
      expect((yield* client.getSpec({ specNo: old.specNo as never })).customerCode).toBe(into);
      expect((yield* client.getQuote({ quoteNo: quote.quoteNo })).customerCode).toBe(into);
      expect((yield* client.listContacts({ customerCode: into })).map((c) => c.surname)).toEqual([
        "ZZ Smith",
      ]);
      const comments = yield* client.listComments({ kind: "customer", key: into });
      expect(JSON.stringify(comments)).toContain("ZZ said hello");

      // Its address book follows under new numbers, with its own address as one more: an order
      // that named no delivery address still goes where it went.
      const addresses = yield* sql<{ id: number; number: number; city: string }>`
        SELECT id, number, city FROM delivery_addresses WHERE customer_code = ${into}
        ORDER BY number
      `;
      expect(addresses.map((a) => a.id).slice(0, 2)).toEqual([own.id, first.id]);
      expect(new Set(addresses.map((a) => a.number)).size).toBe(3);
      expect(addresses[2]!.city).toBe("ZZ Old Town");
      const [moved] = yield* sql<{ address: number | null }>`
        SELECT delivery_address_id AS address FROM sales_orders WHERE order_no = ${old.orderNo}
      `;
      expect(moved!.address).toBe(addresses[2]!.id);
      const [line] = yield* sql<{ address: number | null }>`
        SELECT delivery_address_id AS address FROM sales_order_lines WHERE order_no = ${old.orderNo}
      `;
      expect(line!.address).toBe(addresses[2]!.id);
      const requests = yield* client.pageQuoteRequests({ customerCode: into, limit: 10 });
      expect(requests.rows.map((r) => r.title)).toEqual(["ZZ tray"]);
      const [untouched] = yield* sql<{ address: number | null }>`
        SELECT delivery_address_id AS address FROM sales_orders WHERE order_no = ${kept.orderNo}
      `;
      expect(untouched!.address).toBeNull();

      const prices = yield* sql<{ code: string; description: string }>`
        SELECT customer_code AS code, description FROM customer_prices
        WHERE part_id IN (${old.partId}, ${kept.partId}) AND delivery_address_id IS NULL
        ORDER BY description
      `;
      expect(prices).toEqual([
        { code: into, description: "ZZ 1" },
        { code: from, description: "ZZ 2" },
        { code: into, description: "ZZ 3" },
      ]);

      const rules = yield* sql<{ code: string; notes: string }>`
        SELECT customer_code AS code, notes FROM board_supplier_rules
        WHERE material_id IN (${shared}, ${alone}) ORDER BY notes
      `;
      expect(rules).toEqual([
        { code: into, notes: "ZZ kept" },
        { code: into, notes: "ZZ moved" },
      ]);

      // Searching finds the moved order under the survivor.
      const [found] = yield* sql<{ codes: ReadonlyArray<string> }>`
        SELECT array_agg(DISTINCT account_code) AS codes FROM search_documents
        WHERE account_code IN (${from}, ${into})
      `;
      expect(found!.codes).toContain(into);

      // The duplicate is kept, closed, and off every list it could be picked from.
      const closed = yield* client.getCustomer({ code: from });
      expect(closed.mergedInto).toBe(into);
      expect(closed.inactive).toBe(true);
      const listed = yield* client.pageCustomers({ search: "ZZ Twice", limit: 50 });
      expect(listed.rows.map((c) => c.code)).toContain(into);
      expect(listed.rows.map((c) => c.code)).not.toContain(from);
      const edit = yield* client.updateCustomer({ code: from, inactive: false }).pipe(Effect.flip);
      expect(edit).toMatchObject({ _tag: "ValidationFailed" });
      const again = yield* client.mergeCustomers({ code: from, intoCode: into }).pipe(Effect.flip);
      expect(again).toMatchObject({ _tag: "InvalidState" });
    }),
  );

  it.effect("points earlier merges at the account that stays", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const [a, b, c] = [yield* customer(), yield* customer(), yield* customer()];
      yield* client.mergeCustomers({ code: a, intoCode: b });
      const last = yield* client.mergeCustomers({ code: b, intoCode: c });
      expect([...last.mergedFrom].sort()).toEqual([a, b].sort());
      expect((yield* client.getCustomer({ code: a })).mergedInto).toBe(c);
    }),
  );

  it.effect("refuses two that can't be put together, and says why first", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const sql = yield* SqlClient.SqlClient;
      const from = yield* customer();
      const into = yield* customer();
      const refused = (why: string) =>
        Effect.gen(function* () {
          const preview = yield* client.previewCustomerMerge({ code: from, intoCode: into });
          expect(preview.refusals.join()).toContain(why);
          const error = yield* client
            .mergeCustomers({ code: from, intoCode: into })
            .pipe(Effect.flip);
          expect(error).toMatchObject({ _tag: "InvalidState" });
          expect((yield* client.getCustomer({ code: from })).mergedInto).toBeNull();
        });

      yield* sql`UPDATE customers SET currency_code = 'USD' WHERE code = ${into}`;
      yield* refused("prices and balances");
      yield* sql`UPDATE customers SET currency_code = 'CAD' WHERE code = ${into}`;

      yield* sql`UPDATE customers SET credit_status = 'on_stop' WHERE code = ${from}`;
      yield* refused("on stop");
      yield* sql`UPDATE customers SET credit_status = 'clear' WHERE code = ${from}`;

      yield* sql`UPDATE customers SET account_type = 'prospect' WHERE code = ${into}`;
      yield* refused("prospect");
      yield* sql`UPDATE customers SET account_type = 'customer' WHERE code = ${into}`;

      const self = yield* client
        .previewCustomerMerge({ code: from, intoCode: from })
        .pipe(Effect.flip);
      expect(self).toMatchObject({ _tag: "InvalidState" });

      const sales = yield* client
        .mergeCustomers({ code: from, intoCode: into })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(sales).toMatchObject({ _tag: "Forbidden", permission: "setup.edit" });
      yield* client.mergeCustomers({ code: from, intoCode: into }).pipe(asRoles(["manager"]));
    }),
  );
});
