import { PgClient } from "@effect/sql-pg";
import { expect, layer } from "@effect/vitest";
import { type CustomerCode, isSave, isWrite, RlOneRpcs, staffUserWithRoles } from "@rl-one/domain";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { mayRead } from "../src/history/ChangeHistoryRepo.ts";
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
      const office = staffUserWithRoles(testUser, ["readonly"]);
      const floor = staffUserWithRoles(testUser, ["shopfloor"]);
      for (const field of ["phone", "contact_name", "contact_email"]) {
        expect([mayRead(office, field), mayRead(floor, field)]).toEqual([true, false]);
      }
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

layer(Layer.empty)("which calls run as their user", (it) => {
  it("wraps saves, and leaves lookups alone", () => {
    expect(isSave("recordDelivery")).toBe(true);
    // Needs a write permission, which `isWrite` goes by, but saves nothing.
    expect([isWrite("previewOrderLine"), isSave("previewOrderLine")]).toEqual([true, false]);
  });
});
