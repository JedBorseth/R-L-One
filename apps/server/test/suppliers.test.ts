import { describe, expect, it, layer } from "@effect/vitest";
import { SupplierRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { SupplierHandlers } from "../src/suppliers/handlers.ts";
import { asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

layer(testLayer(SupplierHandlers))("supplier RPCs", (it) => {
  it.effect("lets view-only staff read suppliers but not change them", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SupplierRpcs);
      const code = yield* fixtures.supplier();
      const readonly = asRoles(["readonly"]);
      const supplier = yield* client.getSupplier({ code }).pipe(readonly);
      expect(supplier.code).toBe(code);
      yield* client.listSupplierContacts({ supplierCode: code }).pipe(readonly);

      const update = yield* client
        .updateSupplier({ code, name: "Nope" })
        .pipe(readonly, Effect.flip);
      expect(update).toMatchObject({ _tag: "Forbidden", permission: "purchasing.edit" });
      const contact = yield* client
        .createSupplierContact({ supplierCode: code, surname: "Nope" })
        .pipe(readonly, Effect.flip);
      expect(contact).toMatchObject({ _tag: "Forbidden", permission: "purchasing.edit" });

      const shopfloor = yield* client.listSuppliers({}).pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(shopfloor).toMatchObject({ _tag: "Forbidden", permission: "purchasing.view" });
    }),
  );

  it.effect("creates, lists, gets and patches a supplier", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SupplierRpcs);
      const tax = yield* fixtures.referenceCode("tax_code", zz("T"), { ratePct: 5 });
      const code = zz("S");

      const created = yield* client.createSupplier({
        code,
        name: "Test Board Mill",
        addressLines: ["1", "2", "3", "4", "5", "6"],
        currencyCode: "USD",
        taxCode: tax,
        poEmail: "orders@example.test",
      });
      expect(created.addressLines).toHaveLength(6);
      expect(created.currencyCode).toBe("USD");
      expect(created.taxCode).toBe(tax);
      expect(created.isOutworker).toBe(false);

      const fetched = yield* client.getSupplier({ code });
      expect(fetched.name).toBe("Test Board Mill");

      const found = yield* client.listSuppliers({ search: code.toLowerCase() });
      expect(found.map((s) => s.code)).toEqual([code]);

      const updated = yield* client.updateSupplier({
        code,
        isOutworker: true,
        taxCode: null,
        inactive: true,
      });
      expect(updated.isOutworker).toBe(true);
      expect(updated.taxCode).toBeNull();
      expect(updated.poEmail).toBe("orders@example.test");

      const outworkers = yield* client.listSuppliers({ search: code, isOutworker: true });
      expect(outworkers.map((s) => s.code)).toEqual([code]);
      const active = yield* client.listSuppliers({ search: code, inactive: false });
      expect(active).toHaveLength(0);
    }),
  );

  it.effect("refuses duplicates, unknown codes and missing suppliers", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SupplierRpcs);
      const code = yield* fixtures.supplier();

      const taken = yield* client.createSupplier({ code, name: "Again" }).pipe(Effect.flip);
      expect(taken._tag).toBe("AlreadyExists");

      const badCurrency = yield* client
        .createSupplier({ code: zz("S"), name: "X", currencyCode: "ZZX" })
        .pipe(Effect.flip);
      expect(badCurrency).toMatchObject({ _tag: "UnknownReference", field: "currencyCode" });

      const missing = yield* client.getSupplier({ code: zz("NOPE") }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
      const missingUpdate = yield* client
        .updateSupplier({ code: zz("NOPE"), name: "X" })
        .pipe(Effect.flip);
      expect(missingUpdate._tag).toBe("NotFound");
    }),
  );

  it.effect("maintains supplier contacts", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SupplierRpcs);
      const supplierCode = yield* fixtures.supplier();

      const contact = yield* client.createSupplierContact({
        supplierCode,
        surname: "Brown",
        jobTitle: "Sales",
      });
      const renamed = yield* client.updateSupplierContact({ id: contact.id, surname: "Browne" });
      expect(renamed.surname).toBe("Browne");
      expect(renamed.jobTitle).toBe("Sales");

      const listed = yield* client.listSupplierContacts({ supplierCode });
      expect(listed.map((c) => c.id)).toEqual([contact.id]);

      yield* client.deleteSupplierContact({ id: contact.id });
      expect(yield* client.listSupplierContacts({ supplierCode })).toHaveLength(0);
      const gone = yield* client.deleteSupplierContact({ id: contact.id }).pipe(Effect.flip);
      expect(gone._tag).toBe("NotFound");

      const noSupplier = yield* client
        .createSupplierContact({ supplierCode: zz("NOPE"), surname: "X" })
        .pipe(Effect.flip);
      expect(noSupplier._tag).toBe("NotFound");
    }),
  );

  it.effect("numbers order addresses from 1", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SupplierRpcs);
      const supplierCode = yield* fixtures.supplier();

      const first = yield* client.createSupplierAddress({ supplierCode, name: "Mill yard" });
      const second = yield* client.createSupplierAddress({
        supplierCode,
        name: "Depot",
        addressLines: ["9 Collection Way"],
      });
      expect([first.number, second.number]).toEqual([1, 2]);

      const retired = yield* client.updateSupplierAddress({ id: first.id, active: false });
      expect(retired.active).toBe(false);
      const active = yield* client.listSupplierAddresses({ supplierCode });
      expect(active.map((a) => a.number)).toEqual([2]);
      const all = yield* client.listSupplierAddresses({ supplierCode, includeInactive: true });
      expect(all.map((a) => a.number)).toEqual([1, 2]);

      const missing = yield* client
        .updateSupplierAddress({ id: 2_000_000_000, name: "X" })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("renames a supplier and keeps its records", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SupplierRpcs);
      const sql = yield* SqlClient.SqlClient;
      const code = zz("S");
      const taken = yield* fixtures.supplier();
      yield* client.createSupplier({ code, name: "Old Code Mill", city: "Testville" });
      const stamp = yield* sql<{ createdBy: string }>`
        SELECT created_by AS "createdBy" FROM suppliers WHERE code = ${code}
      `;
      expect(stamp[0]!.createdBy).toBe(testUser.id);

      const newCode = zz("S");
      const renamed = yield* client.renameSupplier({ code, newCode });
      expect(renamed).toMatchObject({ code: newCode, name: "Old Code Mill", city: "Testville" });
      const gone = yield* client.getSupplier({ code }).pipe(Effect.flip);
      expect(gone._tag).toBe("NotFound");
      const clash = yield* client
        .renameSupplier({ code: newCode, newCode: taken })
        .pipe(Effect.flip);
      expect(clash._tag).toBe("AlreadyExists");
    }),
  );
});

describe("schema", () => {
  it("has every supplier RPC", () => expect(SupplierRpcs.requests.size).toBe(12));
});
