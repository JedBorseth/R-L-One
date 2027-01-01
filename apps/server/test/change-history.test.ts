import { PgClient } from "@effect/sql-pg";
import { expect, layer } from "@effect/vitest";
import {
  type CustomerCode,
  HISTORY_AREA_TABLES,
  HISTORY_ROOT_TABLES,
  type IsoDate,
  isSave,
  isWrite,
  RlOneRpcs,
  type Role,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { formatHistoryValue } from "../src/history/ChangeHistoryRepo.ts";
import { HISTORY_FIELDS, mayRead } from "../src/history/fields.ts";
import { historySession } from "../src/history/session.ts";
import { asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

const code = () => zz("H") as CustomerCode;

layer(testLayer(RpcHandlers), { timeout: 30_000 })("the record of changes", (it) => {
  it.effect("records who changed a customer, and each field before and after", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const c = code();
      yield* client.createCustomer({ code: c, name: "ZZ Before", phone: "555-0100" });
      yield* client.updateCustomer({ code: c, name: "ZZ After", creditLimit: 2500 });

      const page = yield* client.listRecordHistory({ kind: "customer", key: c });
      expect(page.nextBefore).toBeNull();
      const [updated, created] = page.entries;
      expect(updated).toMatchObject({
        action: "update",
        table: "customers",
        recordId: c,
        actorId: testUser.id,
        actorName: testUser.name,
        viaAi: false,
      });
      expect(updated!.fields.map((f) => [f.field, f.before, f.after])).toEqual([
        ["credit_limit", "0", "2500"],
        ["name", "ZZ Before", "ZZ After"],
      ]);
      expect(created!.action).toBe("insert");
      expect(created!.fields.find((f) => f.field === "phone")?.after).toBe("555-0100");
      // Blank defaults and timestamps are left out of a new row.
      expect(created!.fields.map((f) => f.field)).not.toContain("email");
      expect(created!.fields.map((f) => f.field)).not.toContain("created_at");
    }),
  );

  it.effect("shows a record's child rows, and follows a renamed key", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const c = code();
      yield* client.createCustomer({ code: c, name: "ZZ Parent" });
      const contact = yield* client.createContact({ customerCode: c, surname: "Zedson" });
      yield* client.deleteContact({ id: contact.id });

      const renamed = code();
      yield* client.renameCustomer({ code: c, newCode: renamed });

      const old = yield* client.listRecordHistory({ kind: "customer", key: c });
      expect(old.entries).toEqual([]);
      const page = yield* client.listRecordHistory({ kind: "customer", key: renamed });
      const steps = page.entries.map((e) => [e.table, e.action, e.label]);
      expect(steps).toContainEqual(["contacts", "insert", "Zedson"]);
      expect(steps).toContainEqual(["contacts", "delete", "Zedson"]);
      expect(steps.at(-1)).toEqual(["customers", "insert", null]);
      const rename = page.entries.find((e) => e.fields.some((f) => f.field === "code"));
      expect(rename?.fields.find((f) => f.field === "code")).toMatchObject({
        before: c,
        after: renamed,
      });
    }),
  );

  it.effect("records a delivery address's contact, for staff who see contact details", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const c = code();
      yield* client.createCustomer({ code: c, name: "ZZ Docks" });
      const dock = yield* client.createDeliveryAddress({ customerCode: c, name: "ZZ Dock" });
      yield* client.updateDeliveryAddress({
        id: dock.id,
        contactName: "Zed Dock",
        contactEmail: "dock@zz.example",
      });
      const page = yield* client.listRecordHistory({ kind: "customer", key: c });
      expect(page.entries[0]).toMatchObject({ table: "delivery_addresses", label: "ZZ Dock" });
      expect(page.entries[0]!.fields.map((f) => [f.field, f.after])).toEqual([
        ["contact_email", "dock@zz.example"],
        ["contact_name", "Zed Dock"],
      ]);
    }),
  );

  it.effect("files a spec's breaks and route under the spec", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const sql = yield* SqlClient.SqlClient;
      const customer = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customer);
      yield* sql`
        UPDATE spec_qty_breaks SET price_each = 2.25
        WHERE spec_version_id = ${spec.specVersionId} AND seq = 1`;

      const page = yield* client.listRecordHistory({
        kind: "spec",
        key: spec.specNo,
      });
      const priced = page.entries.find(
        (e) => e.table === "spec_qty_breaks" && e.action === "update",
      );
      expect(priced?.label).toBe("500");
      expect(priced?.fields).toMatchObject([{ field: "price_each", before: "2", after: "2.25" }]);
      // Written by hand, outside any RPC: nobody named.
      expect(priced?.actorId).toBeNull();
      expect(page.entries.filter((e) => e.table === "spec_versions")).toHaveLength(1);
    }),
  );

  it.effect("gives the reason typed on an order line's change, and codes as words", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const { specNo } = yield* fixtures.spec(yield* fixtures.customer());
      const { order, line } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: "2071-01-05" as IsoDate,
      });
      yield* client.amendOrderLine({
        lineId: line.id,
        priceOption: "set",
        price: 1.25,
        note: "ZZ agreed by phone",
      });
      const { entries } = yield* client.listRecordHistory({
        kind: "salesOrder",
        key: String(order.orderNo),
      });
      const changed = entries.find((e) => e.table === "sales_order_lines" && e.action === "update");
      expect(changed?.fields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: "price", after: "1.25" }),
          expect.objectContaining({ field: "price_source", after: "typed by hand" }),
          expect.objectContaining({ field: "amendment_reason", after: "ZZ agreed by phone" }),
        ]),
      );
    }),
  );

  it.effect("pages newest first", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const c = code();
      yield* client.createCustomer({ code: c, name: "ZZ 1" });
      for (const name of ["ZZ 2", "ZZ 3", "ZZ 4"]) yield* client.updateCustomer({ code: c, name });

      const first = yield* client.listRecordHistory({ kind: "customer", key: c, limit: 2 });
      expect(first.entries.map((e) => e.fields.find((f) => f.field === "name")?.after)).toEqual([
        "ZZ 4",
        "ZZ 3",
      ]);
      expect(first.nextBefore).toBe(first.entries[1]!.id);
      const rest = yield* client.listRecordHistory({
        kind: "customer",
        key: c,
        limit: 2,
        before: first.nextBefore!,
      });
      expect(rest.entries.map((e) => e.action)).toEqual(["update", "insert"]);
      expect(rest.nextBefore).toBeNull();
    }),
  );

  it.effect("withholds prices from staff who can't see them, and refuses other areas", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const c = code();
      yield* client.createCustomer({ code: c, name: "ZZ Prices" });
      yield* client.updateCustomer({ code: c, name: "ZZ Prices 2" });
      yield* fixtures.spec(c);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE specs SET potential_value = 1000 WHERE customer_code = ${c}`;
      const specNo = (yield* sql<{ itemNo: string }>`
        SELECT item_no AS "itemNo" FROM specs WHERE customer_code = ${c}`)[0]!.itemNo;

      const readonly = yield* client
        .listRecordHistory({ kind: "spec", key: specNo })
        .pipe(asRoles(["readonly"]));
      const value = readonly.entries
        .flatMap((e) => e.fields)
        .find((f) => f.field === "potential_value");
      expect(value).toMatchObject({ hidden: true, before: null, after: null });

      const floor = yield* client
        .listRecordHistory({ kind: "customer", key: c })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(floor).toMatchObject({ _tag: "Forbidden", permission: "sales.view" });
    }),
  );

  it.effect("shows a quote's inputs and notes as its page does", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const quote = yield* client.createQuote({
        quoteType: "custom",
        customerCode: yield* fixtures.customer(),
      });
      yield* client.saveQuote({
        quoteNo: quote.quoteNo,
        inputs: { columns: { mode: "qty", values: [1000] }, unitCost: 1, gpPct: 50 },
        notesDoc: [{ id: "a", type: "p", text: "Call Zed\n604-555-0100 first" }],
      });
      const quoteAs = (role: Role) =>
        Effect.gen(function* () {
          const shown = yield* client.getQuote({ quoteNo: quote.quoteNo }).pipe(asRoles([role]));
          const { entries } = yield* client
            .listRecordHistory({ kind: "quote", key: String(quote.quoteNo) })
            .pipe(asRoles([role]));
          const field = (name: string) =>
            entries.flatMap((e) => e.fields).find((f) => f.field === name);
          return { shown, inputs: field("inputs"), notes: field("notes_doc") };
        });

      for (const role of ["sales", "estimating", "production", "purchasing"] as const) {
        const { shown, inputs, notes } = yield* quoteAs(role);
        expect(inputs?.hidden, role).toBe(shown.inputs === null);
        expect(notes?.after, role).toContain(JSON.stringify(shown.notesDoc[0]!.text));
      }
      // Quotes are the office's: the shop floor opens neither the quote nor its history.
      expect(yield* quoteAs("shopfloor").pipe(Effect.flip)).toMatchObject({
        _tag: "Forbidden",
        permission: "quotes.view",
      });
      expect((yield* quoteAs("sales")).inputs?.hidden).toBe(false);

      // A later save says what changed in words, not the whole of what is kept.
      yield* client.saveQuote({
        quoteNo: quote.quoteNo,
        inputs: { columns: { mode: "qty", values: [1000, 2500] }, unitCost: 1, marginPct: 45 },
      });
      const latest = (yield* quoteAs("sales")).inputs;
      expect(latest).toMatchObject({
        before: "Quantities 1000; Margin % 25",
        after: "Quantities 1000, 2500; Margin % 45",
      });
      expect((yield* quoteAs("production")).inputs?.hidden).toBe(true);
    }),
  );

  it.effect("shows a sample's people and phone numbers to staff who see contact details", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const spec = yield* fixtures.spec(yield* fixtures.customer());
      yield* client.createSpecSample({
        specNo: spec.specNo,
        requestedBy: "Zed Asker",
        quantity: 5,
        notes: "Two flat, call 604-555-0100",
      });
      const sampleAs = (roles: ReadonlyArray<Role>) =>
        client.listRecordHistory({ kind: "spec", key: spec.specNo }).pipe(
          asRoles(roles),
          Effect.map((page) => {
            const entry = page.entries.find((e) => e.table === "spec_samples");
            const field = (name: string) => entry?.fields.find((f) => f.field === name);
            return { by: field("requested_by"), notes: field("notes"), qty: field("quantity") };
          }),
        );

      expect(yield* sampleAs(["shopfloor"])).toMatchObject({
        by: { hidden: true, before: null, after: null },
        notes: { hidden: false, after: "Two flat, call [contact hidden]" },
        qty: { hidden: false, after: "5" },
      });
      for (const role of ["readonly", "sales", "production", "estimating"] as const) {
        expect(yield* sampleAs([role]), role).toMatchObject({
          by: { hidden: false, after: "Zed Asker" },
          notes: { hidden: false, after: "Two flat, call 604-555-0100" },
        });
      }
    }),
  );

  it.effect("shows a purchase order's prices to staff who see costs", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const supplierCode = yield* fixtures.supplier();
      const po = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ tape", quantity: 10, price: 4 }],
      });
      const lineAs = (role: Role) =>
        client.listRecordHistory({ kind: "purchaseOrder", key: String(po.poNo) }).pipe(
          asRoles([role]),
          Effect.map((page) => {
            const entry = page.entries.find((e) => e.table === "purchase_order_lines");
            const field = (name: string) => entry?.fields.find((f) => f.field === name);
            return { label: entry?.label, price: field("price"), what: field("description") };
          }),
        );

      for (const role of ["purchasing", "estimating", "accounts", "manager"] as const) {
        expect(yield* lineAs(role), role).toMatchObject({ price: { hidden: false, after: "4" } });
      }
      for (const role of ["sales", "production", "readonly"] as const) {
        expect(yield* lineAs(role), role).toMatchObject({
          label: "1",
          price: { hidden: true, before: null, after: null },
          what: { hidden: false, after: "ZZ tape" },
        });
      }
    }),
  );

  it.effect("records a job named on a sundry PO after it was sent", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const spec = yield* fixtures.spec(yield* fixtures.customer());
      const { line } = yield* client.createOrderFromSpec({
        specNo: spec.specNo,
        quantity: 100,
        price: 2,
        dueOn: "2071-01-05" as IsoDate,
      });
      const po = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode: yield* fixtures.supplier(),
        lines: [{ description: "ZZ tape", quantity: 10, price: 4 }],
      });
      yield* client.recordPurchaseOrderSent({ poNo: po.poNo, method: "email" });
      yield* client.updatePurchaseOrderLine({
        id: po.lines[0]!.id,
        worksOrderNo: line.worksOrderNo,
      });
      const { entries } = yield* client.listRecordHistory({
        kind: "purchaseOrder",
        key: String(po.poNo),
      });
      expect(entries[0]).toMatchObject({
        action: "update",
        table: "purchase_order_lines",
        actorName: testUser.name,
        fields: [{ field: "works_order_no", before: null, after: String(line.worksOrderNo) }],
      });
    }),
  );

  it.effect("names who printed or sent a document, not their id", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const po = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode: yield* fixtures.supplier(),
        lines: [{ description: "ZZ tape", quantity: 10, price: 4 }],
      });
      yield* client.markPurchaseOrdersPrinted({ poNos: [po.poNo] });
      const { entries } = yield* client.listRecordHistory({
        kind: "purchaseOrder",
        key: String(po.poNo),
      });
      const who = entries.flatMap((e) => e.fields).filter((f) => f.field.endsWith("_by"));
      expect(who.map((f) => f.after)).toContain(testUser.name);
      expect(who.map((f) => f.after)).not.toContain(testUser.id);
    }),
  );

  it.effect("keeps a comment's old words, and a deleted one's, however long", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const spec = yield* fixtures.spec(yield* fixtures.customer());
      const record = { kind: "spec", key: spec.specNo } as const;
      const long = `Ask Zed on 604-555-0100. ${"ZZ long ".repeat(400)}`.trim();
      const { comment } = yield* client.addComment({ ...record, body: long, mentions: [] });
      yield* client.editComment({ id: comment.id, body: "ZZ shorter", mentions: [] });
      yield* client.deleteComment({ id: comment.id });

      const commentsSeen = (roles: ReadonlyArray<Role>) =>
        client.listRecordHistory(record).pipe(
          asRoles(roles),
          Effect.map((page) =>
            page.entries
              .filter((e) => e.table === "comments")
              .map((e) => [e.action, e.actorId, ...e.fields.flatMap((f) => [f.before, f.after])]),
          ),
        );
      expect(yield* commentsSeen(["sales"])).toEqual([
        ["delete", testUser.id, "ZZ shorter", null],
        ["update", testUser.id, long, "ZZ shorter"],
        ["insert", testUser.id, null, long],
      ]);
      // As in other text, without `contacts.view`.
      const [, , posted] = yield* commentsSeen(["shopfloor"]);
      expect(posted![3]).toContain("Ask Zed on [contact hidden]. ZZ long");
    }),
  );

  it.effect("files a quote's comments under the quote, and follows a renamed customer", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const c = code();
      yield* client.createCustomer({ code: c, name: "ZZ Talk" });
      const { quoteNo } = yield* client.createQuote({ quoteType: "custom", customerCode: c });
      const added = (kind: "quote" | "customer", key: string) =>
        client
          .listRecordHistory({ kind, key })
          .pipe(
            Effect.map((page) =>
              page.entries.filter((e) => e.table === "comments").map((e) => e.action),
            ),
          );
      yield* client.addComment({ kind: "quote", key: String(quoteNo), body: "ZZ", mentions: [] });
      yield* client.addComment({ kind: "customer", key: c, body: "ZZ", mentions: [] });
      const renamed = code();
      yield* client.renameCustomer({ code: c, newCode: renamed });
      expect(yield* added("quote", String(quoteNo))).toEqual(["insert"]);
      // Following the customer to its new code is no change to the comment.
      expect(yield* added("customer", renamed)).toEqual(["insert"]);
    }),
  );

  it.effect("has an empty page for a record that doesn't exist", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const page = yield* client.listRecordHistory({ kind: "quote", key: "999999999" });
      expect(page).toMatchObject({ entries: [], nextBefore: null });
      const bad = yield* client.listRecordHistory({ kind: "invoice", key: "not-a-number" });
      expect(bad.entries).toEqual([]);
    }),
  );

  it.effect("names the importer for its connection, briefly", () =>
    Effect.gen(function* () {
      const c = code();
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`INSERT INTO customers (code, name) VALUES (${c}, 'ZZ Imported')`;
        yield* sql`UPDATE customers SET name = 'ZZ Imported 2' WHERE code = ${c}`;
      }).pipe(
        Effect.provide(
          PgClient.layerConfig({
            url: Config.Redacted("DATABASE_URL"),
            startupParameters: Config.succeed(historySession("orderline-import")),
          }),
        ),
      );
      const client = yield* RpcTest.makeClient(RlOneRpcs);
      const page = yield* client.listRecordHistory({ kind: "customer", key: c });
      expect(page.entries.map((e) => [e.action, e.actorId, e.fields.length])).toEqual([
        ["update", "orderline-import", 1],
        ["insert", "orderline-import", 0],
      ]);
    }),
  );

  it.effect("says who sees every column it records", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // `recorded` leaves out the columns `track_change_history` does.
      const columns = yield* sql<{ name: string; recorded: boolean }>`
        SELECT h.table_name || '.' || a.attname AS name,
               a.attgenerated = '' AND a.atttypid <> 'tsvector'::regtype AND a.attname NOT IN
                 ('created_at', 'updated_at', 'updated_by', 'idempotency_key')
                 AND a.attname <> ALL (h.skipped_columns) AS recorded
        FROM change_history_tables h
        JOIN pg_attribute a ON a.attrelid = h.table_name::regclass
        WHERE a.attnum > 0 AND NOT a.attisdropped
          AND (coalesce(h.root_table, h.table_name) IN
                 ${sql.in([...Object.values(HISTORY_ROOT_TABLES), "*"])}
               OR h.table_name IN
                 ${sql.in(Object.values(HISTORY_AREA_TABLES).flatMap((a) => a.tables))})`;
      const listed = Object.entries(HISTORY_FIELDS).flatMap(([table, groups]) =>
        Object.values(groups).flatMap((names) => names.map((name) => `${table}.${name}`)),
      );
      const missing = columns.filter((c) => c.recorded).map((c) => c.name);
      expect(missing.filter((name) => !listed.includes(name))).toEqual([]);
      const real = columns.map((c) => c.name);
      expect(listed.filter((name) => !real.includes(name))).toEqual([]);
      expect(listed.filter((name, i) => listed.indexOf(name) !== i)).toEqual([]);
    }),
  );

  it.effect("records every table it lists, and keeps its own rows out of the live feed", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const missing = yield* sql<{ name: string }>`
        SELECT h.table_name AS name FROM change_history_tables h
        WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t
                          WHERE t.tgrelid = h.table_name::regclass AND t.tgname = 'change_history')`;
      expect(missing).toEqual([]);
      const [ignored] = yield* sql<{ ignored: boolean }>`
        SELECT live_changes_ignores('change_history') AS ignored`;
      expect(ignored!.ignored).toBe(true);
    }),
  );
});

layer(Layer.empty)("who sees a recorded field", (it) => {
  const ROLES_WITH = {
    prices: ["admin", "manager", "sales", "estimating", "accounts"],
    costs: ["admin", "manager", "estimating", "purchasing", "accounts"],
    all: ["admin", "manager", "estimating", "accounts"],
    margins: ["admin", "manager", "sales", "estimating", "accounts"],
  } as const;
  const OFFICE = [
    "admin",
    "manager",
    "sales",
    "estimating",
    "production",
    "purchasing",
    "accounts",
    "readonly",
  ] as const;
  const seenBy = (table: string, field: string) =>
    [...OFFICE, "shopfloor" as const].filter((role) =>
      mayRead(staffUserWithRoles(testUser, [role]), table, field),
    );

  it.each([
    ["sales_order_lines", "price", ROLES_WITH.prices],
    ["sales_order_lines", "rolled_back_from", ROLES_WITH.prices],
    ["sales_order_lines", "cost_price", ROLES_WITH.costs],
    ["quotes", "usd_sell", ROLES_WITH.prices],
    ["quotes", "ai_notes", ROLES_WITH.prices],
    ["quotes", "results", ROLES_WITH.all],
    ["quotes", "inputs", ["admin", "manager", "sales", "estimating", "accounts"]],
    ["quotes", "price_unit", [...OFFICE, "shopfloor"]],
    ["quotes", "fx_usdcad", ROLES_WITH.prices],
    ["quote_breaks", "margin_pct", ROLES_WITH.margins],
    ["quote_breaks", "unit_cost", ROLES_WITH.costs],
    [
      "spec_qty_breaks",
      "markup_pct",
      ["admin", "manager", "sales", "estimating", "purchasing", "accounts"],
    ],
    ["quotes", "copy_attention", OFFICE],
    ["spec_samples", "replied_by", OFFICE],
    ["delivery_addresses", "contact_name", OFFICE],
    ["delivery_addresses", "address_lines", OFFICE],
    ["supplier_part_prices", "price", ROLES_WITH.costs],
    ["purchase_order_lines", "discount_pct", [...OFFICE, "shopfloor"]],
    ["customer_prices", "description", ROLES_WITH.prices],
    ["customer_price_bands", "from_qty", ROLES_WITH.prices],
    ["invoice_lines", "discount_pct", [...OFFICE, "shopfloor"]],
    ["invoice_lines", "price", ROLES_WITH.prices],
    ["works_orders", "due_on", [...OFFICE, "shopfloor"]],
    ["works_orders", "a_column_nobody_listed", []],
    ["a_table_nobody_listed", "id", []],
  ])("%s.%s", (table, field, roles) => {
    expect(seenBy(table, field)).toEqual(roles);
  });
});

layer(Layer.empty)("which calls run as their user", (it) => {
  it("wraps saves, and leaves lookups alone", () => {
    expect(isSave("recordDelivery")).toBe(true);
    // Needs a write permission, which `isWrite` goes by, but saves nothing.
    expect([isWrite("previewOrderLine"), isSave("previewOrderLine")]).toEqual([true, false]);
  });
});

layer(Layer.empty)("a recorded value in words", (it) => {
  it("names the wording a quote was sent with, never as code", () => {
    const sent = {
      version: 3,
      versionDate: "2034-01-15",
      changed: false,
      terms: "ZZ net 30",
      closing: "ZZ thanks",
      printValidUntil: true,
    };
    expect(formatHistoryValue("sent_terms", sent)).toBe("Version 3 of Setup's terms (01/15/34)");
    expect(formatHistoryValue("sent_terms", { ...sent, changed: true })).toBe(
      "Version 3 of Setup's terms (01/15/34), changed for this quote",
    );
  });
});
