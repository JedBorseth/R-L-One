import { expect, layer } from "@effect/vitest";
import { type Role, SupplierRpcs } from "@rl-one/domain";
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

  it.effect("sends what a small order costs only to staff who may see costs", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SupplierRpcs);
      const code = zz("S");
      yield* client.createSupplier({ code, name: code, boardSmallOrderPremium: 75 });
      const sent = (role: Role) =>
        Effect.gen(function* () {
          const one = yield* client.getSupplier({ code });
          const listed = yield* client.listSuppliers({ search: code });
          const paged = yield* client.pageSuppliers({ search: code });
          return [one, ...listed, ...paged.rows].map((s) => s.boardSmallOrderPremium);
        }).pipe(asRoles([role]));
      for (const role of ["readonly", "warehouse", "production", "sales"] as const) {
        expect(yield* sent(role), role).toEqual([null, null, null]);
      }
      expect(yield* sent("purchasing")).toEqual([75, 75, 75]);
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
        fax: "555-0143",
        region: "WA",
        country: "US",
      });
      // A supplier is in Canada unless it says otherwise.
      expect(created).toMatchObject({ fax: "555-0143", region: "WA", country: "US" });
      expect((yield* client.getSupplier({ code: yield* fixtures.supplier() })).country).toBe("CA");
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
      // What a change leaves out is kept.
      expect(updated).toMatchObject({ fax: "555-0143", country: "US" });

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
      // An address is in Canada until it is given a country.
      expect(first.country).toBe("CA");
      const abroad = yield* client.updateSupplierAddress({
        id: second.id,
        region: "WA",
        country: "US",
      });
      expect(abroad).toMatchObject({ region: "WA", country: "US" });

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

  it.effect("keeps a supplier's buyer, home/import flag, default nominal and payment terms", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SupplierRpcs);
      const buyer = yield* fixtures.referenceCode("buyer", zz("B"));
      const code = zz("S");

      yield* client.createSupplier({ code, name: "ZZ Import Mill" });

      const updated = yield* client.updateSupplier({
        code,
        buyerCode: buyer,
        homeImport: "import",
        defaultNominal: "5000-ZZ",
        paymentTerms: "Net 30",
      });
      expect(updated).toMatchObject({
        buyerCode: buyer,
        homeImport: "import",
        defaultNominal: "5000-ZZ",
        paymentTerms: "Net 30",
      });
      const byBuyer = yield* client.listSuppliers({ buyerCode: buyer });
      expect(byBuyer.map((s) => s.code)).toEqual([code]);

      const badBuyer = yield* client
        .updateSupplier({ code, buyerCode: "ZZNOBUYER" })
        .pipe(Effect.flip);
      expect(badBuyer).toMatchObject({ _tag: "UnknownReference", field: "buyerCode" });

      const cleared = yield* client.updateSupplier({ code, buyerCode: null });
      expect(cleared.buyerCode).toBeNull();
    }),
  );

  it.effect("keeps one main contact, with fax and contact code", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SupplierRpcs);
      const supplierCode = yield* fixtures.supplier();

      const first = yield* client.createSupplierContact({
        supplierCode,
        surname: "Able",
        forename: "Ann",
        fax: "555-0101",
        contactCode: "ZZA1",
        isMain: true,
      });
      expect(first).toMatchObject({ fax: "555-0101", contactCode: "ZZA1", isMain: true });
      expect((yield* client.getSupplier({ code: supplierCode })).mainContactName).toBe("Ann Able");

      // A second main contact takes the mark from the first.
      const second = yield* client.createSupplierContact({
        supplierCode,
        surname: "Baker",
        isMain: true,
      });
      let listed = yield* client.listSupplierContacts({ supplierCode });
      expect(listed.map((c) => [c.id, c.isMain])).toEqual([
        [second.id, true],
        [first.id, false],
      ]);

      // Marking an existing contact main moves it back.
      yield* client.updateSupplierContact({ id: first.id, isMain: true });
      listed = yield* client.listSupplierContacts({ supplierCode });
      expect(listed.map((c) => [c.id, c.isMain])).toEqual([
        [first.id, true],
        [second.id, false],
      ]);

      // Who is told when we pay them is marked apart from it.
      const remittances = yield* client.updateSupplierContact({
        id: second.id,
        isRemittance: true,
      });
      expect(remittances).toMatchObject({ isMain: false, isRemittance: true });
      expect((yield* client.listSupplierContacts({ supplierCode }))[0]).toMatchObject({
        id: first.id,
        isRemittance: false,
      });

      // Unmarking leaves the supplier with no main contact.
      yield* client.updateSupplierContact({ id: first.id, isMain: false });
      expect((yield* client.getSupplier({ code: supplierCode })).mainContactName).toBeNull();

      const missing = yield* client
        .updateSupplierContact({ id: 2_000_000_000, isMain: true })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("deletes an order address unless a purchase order uses it", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SupplierRpcs);
      const sql = yield* SqlClient.SqlClient;
      const supplierCode = yield* fixtures.supplier();
      const spare = yield* client.createSupplierAddress({ supplierCode, name: "Spare yard" });
      const used = yield* client.createSupplierAddress({ supplierCode, name: "Used yard" });
      const poNo = 900_000_000 + Math.floor(Math.random() * 99_999_999);
      yield* sql`
        INSERT INTO purchase_orders (po_no, type, category, supplier_code, supplier_address_id)
        VALUES (${poNo}, 'sundry', 'sundries', ${supplierCode}, ${used.id})
      `;

      yield* client.deleteSupplierAddress({ id: spare.id });
      const refused = yield* client.deleteSupplierAddress({ id: used.id }).pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");
      const left = yield* client.listSupplierAddresses({ supplierCode, includeInactive: true });
      expect(left.map((a) => a.id)).toEqual([used.id]);
      const gone = yield* client.deleteSupplierAddress({ id: spare.id }).pipe(Effect.flip);
      expect(gone._tag).toBe("NotFound");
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

      // A board price typed on a quote names its supplier inside the quote's inputs.
      const [quote] = yield* sql<{ id: number }>`
        INSERT INTO quotes (quote_no, quote_type, inputs)
        VALUES (next_number('quote'), 'custom',
                jsonb_build_object('board', jsonb_build_object('custom',
                  jsonb_build_object('supplierCode', ${code}::text, 'grade', 'ZZ 32C'))))
        RETURNING id
      `;
      // Its inputs are not a whole quote, so its page could not open: leave none behind.
      yield* Effect.addFinalizer(() =>
        sql`DELETE FROM quotes WHERE id = ${quote!.id}`.pipe(Effect.orDie),
      );

      const newCode = zz("S");
      const renamed = yield* client.renameSupplier({ code, newCode });
      expect(renamed).toMatchObject({ code: newCode, name: "Old Code Mill", city: "Testville" });
      const typed = yield* sql<{ supplierCode: string; grade: string }>`
        SELECT inputs #>> '{board,custom,supplierCode}' AS "supplierCode",
               inputs #>> '{board,custom,grade}' AS grade
        FROM quotes WHERE id = ${quote!.id}
      `;
      expect(typed).toEqual([{ supplierCode: newCode, grade: "ZZ 32C" }]);
      const gone = yield* client.getSupplier({ code }).pipe(Effect.flip);
      expect(gone._tag).toBe("NotFound");
      const clash = yield* client
        .renameSupplier({ code: newCode, newCode: taken })
        .pipe(Effect.flip);
      expect(clash._tag).toBe("AlreadyExists");
    }),
  );
});
