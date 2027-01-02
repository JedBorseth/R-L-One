import { expect } from "@effect/vitest";
import type { Role } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { SupplierHandlers } from "../src/suppliers/handlers.ts";
import {
  asRoles,
  fixtures,
  layer,
  refusedAs,
  rpc,
  sql,
  testLayer,
  testUser,
  zz,
} from "./support.ts";

layer(testLayer(SupplierHandlers))("supplier RPCs", (it) => {
  it("lets view-only staff read suppliers but not change them", function* () {
    const code = yield* fixtures.supplier();
    const readonly = asRoles(["readonly"]);
    const supplier = yield* rpc.getSupplier({ code }).pipe(readonly);
    expect(supplier.code).toBe(code);
    yield* rpc.listSupplierContacts({ supplierCode: code }).pipe(readonly);

    yield* rpc
      .updateSupplier({ code, name: "Nope" })
      .pipe(readonly, refusedAs("Forbidden", { permission: "purchasing.edit" }));
    yield* rpc
      .createSupplierContact({ supplierCode: code, surname: "Nope" })
      .pipe(readonly, refusedAs("Forbidden", { permission: "purchasing.edit" }));

    yield* rpc
      .listSuppliers({})
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden", { permission: "purchasing.view" }));
  });

  it("sends what a small order costs only to staff who may see costs", function* () {
    const code = zz("S");
    yield* rpc.createSupplier({ code, name: code, boardSmallOrderPremium: 75 });
    const sent = (role: Role) =>
      Effect.gen(function* () {
        const one = yield* rpc.getSupplier({ code });
        const listed = yield* rpc.listSuppliers({ search: code });
        const paged = yield* rpc.pageSuppliers({ search: code });
        return [one, ...listed, ...paged.rows].map((s) => s.boardSmallOrderPremium);
      }).pipe(asRoles([role]));
    for (const role of ["readonly", "warehouse", "production", "sales"] as const) {
      expect(yield* sent(role), role).toEqual([null, null, null]);
    }
    expect(yield* sent("purchasing")).toEqual([75, 75, 75]);
  });

  it("creates, lists, gets and patches a supplier", function* () {
    const tax = yield* fixtures.referenceCode("tax_code", zz("T"), { ratePct: 5 });
    const code = zz("S");

    const created = yield* rpc.createSupplier({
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
    expect((yield* rpc.getSupplier({ code: yield* fixtures.supplier() })).country).toBe("CA");
    expect(created.addressLines).toHaveLength(6);
    expect(created.currencyCode).toBe("USD");
    expect(created.taxCode).toBe(tax);
    expect(created.isOutworker).toBe(false);

    const fetched = yield* rpc.getSupplier({ code });
    expect(fetched.name).toBe("Test Board Mill");

    const found = yield* rpc.listSuppliers({ search: code.toLowerCase() });
    expect(found.map((s) => s.code)).toEqual([code]);

    const updated = yield* rpc.updateSupplier({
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

    const outworkers = yield* rpc.listSuppliers({ search: code, isOutworker: true });
    expect(outworkers.map((s) => s.code)).toEqual([code]);
    const active = yield* rpc.listSuppliers({ search: code, inactive: false });
    expect(active).toHaveLength(0);
  });

  it("refuses duplicates, unknown codes and missing suppliers", function* () {
    const code = yield* fixtures.supplier();

    yield* rpc.createSupplier({ code, name: "Again" }).pipe(refusedAs("AlreadyExists"));

    yield* rpc
      .createSupplier({ code: zz("S"), name: "X", currencyCode: "ZZX" })
      .pipe(refusedAs("UnknownReference", { field: "currencyCode" }));

    yield* rpc.getSupplier({ code: zz("NOPE") }).pipe(refusedAs("NotFound"));
    yield* rpc.updateSupplier({ code: zz("NOPE"), name: "X" }).pipe(refusedAs("NotFound"));
  });

  it("maintains supplier contacts", function* () {
    const supplierCode = yield* fixtures.supplier();

    const contact = yield* rpc.createSupplierContact({
      supplierCode,
      surname: "Brown",
      jobTitle: "Sales",
    });
    const renamed = yield* rpc.updateSupplierContact({ id: contact.id, surname: "Browne" });
    expect(renamed.surname).toBe("Browne");
    expect(renamed.jobTitle).toBe("Sales");

    const listed = yield* rpc.listSupplierContacts({ supplierCode });
    expect(listed.map((c) => c.id)).toEqual([contact.id]);

    yield* rpc.deleteSupplierContact({ id: contact.id });
    expect(yield* rpc.listSupplierContacts({ supplierCode })).toHaveLength(0);
    yield* rpc.deleteSupplierContact({ id: contact.id }).pipe(refusedAs("NotFound"));

    yield* rpc
      .createSupplierContact({ supplierCode: zz("NOPE"), surname: "X" })
      .pipe(refusedAs("NotFound"));
  });

  it("numbers order addresses from 1", function* () {
    const supplierCode = yield* fixtures.supplier();

    const first = yield* rpc.createSupplierAddress({ supplierCode, name: "Mill yard" });
    const second = yield* rpc.createSupplierAddress({
      supplierCode,
      name: "Depot",
      addressLines: ["9 Collection Way"],
    });
    expect([first.number, second.number]).toEqual([1, 2]);
    // An address is in Canada until it is given a country.
    expect(first.country).toBe("CA");
    const abroad = yield* rpc.updateSupplierAddress({
      id: second.id,
      region: "WA",
      country: "US",
    });
    expect(abroad).toMatchObject({ region: "WA", country: "US" });

    const retired = yield* rpc.updateSupplierAddress({ id: first.id, active: false });
    expect(retired.active).toBe(false);
    const active = yield* rpc.listSupplierAddresses({ supplierCode });
    expect(active.map((a) => a.number)).toEqual([2]);
    const all = yield* rpc.listSupplierAddresses({ supplierCode, includeInactive: true });
    expect(all.map((a) => a.number)).toEqual([1, 2]);

    yield* rpc.updateSupplierAddress({ id: 2_000_000_000, name: "X" }).pipe(refusedAs("NotFound"));
  });

  it("keeps a supplier's buyer, home/import flag, default nominal and payment terms", function* () {
    const buyer = yield* fixtures.referenceCode("buyer", zz("B"));
    const code = zz("S");

    yield* rpc.createSupplier({ code, name: "ZZ Import Mill" });

    const updated = yield* rpc.updateSupplier({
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
    const byBuyer = yield* rpc.listSuppliers({ buyerCode: buyer });
    expect(byBuyer.map((s) => s.code)).toEqual([code]);

    yield* rpc
      .updateSupplier({ code, buyerCode: "ZZNOBUYER" })
      .pipe(refusedAs("UnknownReference", { field: "buyerCode" }));

    const cleared = yield* rpc.updateSupplier({ code, buyerCode: null });
    expect(cleared.buyerCode).toBeNull();
  });

  it("keeps one main contact, with fax and contact code", function* () {
    const supplierCode = yield* fixtures.supplier();

    const first = yield* rpc.createSupplierContact({
      supplierCode,
      surname: "Able",
      forename: "Ann",
      fax: "555-0101",
      contactCode: "ZZA1",
      isMain: true,
    });
    expect(first).toMatchObject({ fax: "555-0101", contactCode: "ZZA1", isMain: true });
    expect((yield* rpc.getSupplier({ code: supplierCode })).mainContactName).toBe("Ann Able");

    // A second main contact takes the mark from the first.
    const second = yield* rpc.createSupplierContact({
      supplierCode,
      surname: "Baker",
      isMain: true,
    });
    let listed = yield* rpc.listSupplierContacts({ supplierCode });
    expect(listed.map((c) => [c.id, c.isMain])).toEqual([
      [second.id, true],
      [first.id, false],
    ]);

    // Marking an existing contact main moves it back.
    yield* rpc.updateSupplierContact({ id: first.id, isMain: true });
    listed = yield* rpc.listSupplierContacts({ supplierCode });
    expect(listed.map((c) => [c.id, c.isMain])).toEqual([
      [first.id, true],
      [second.id, false],
    ]);

    // Who is told when we pay them is marked apart from it.
    const remittances = yield* rpc.updateSupplierContact({
      id: second.id,
      isRemittance: true,
    });
    expect(remittances).toMatchObject({ isMain: false, isRemittance: true });
    expect((yield* rpc.listSupplierContacts({ supplierCode }))[0]).toMatchObject({
      id: first.id,
      isRemittance: false,
    });

    // Unmarking leaves the supplier with no main contact.
    yield* rpc.updateSupplierContact({ id: first.id, isMain: false });
    expect((yield* rpc.getSupplier({ code: supplierCode })).mainContactName).toBeNull();

    yield* rpc
      .updateSupplierContact({ id: 2_000_000_000, isMain: true })
      .pipe(refusedAs("NotFound"));
  });

  it("deletes an order address unless a purchase order uses it", function* () {
    const supplierCode = yield* fixtures.supplier();
    const spare = yield* rpc.createSupplierAddress({ supplierCode, name: "Spare yard" });
    const used = yield* rpc.createSupplierAddress({ supplierCode, name: "Used yard" });
    const poNo = 900_000_000 + Math.floor(Math.random() * 99_999_999);
    yield* sql`
        INSERT INTO purchase_orders (po_no, type, category, supplier_code, supplier_address_id)
        VALUES (${poNo}, 'sundry', 'sundries', ${supplierCode}, ${used.id})
      `;

    yield* rpc.deleteSupplierAddress({ id: spare.id });
    yield* rpc.deleteSupplierAddress({ id: used.id }).pipe(refusedAs("InvalidState"));
    const left = yield* rpc.listSupplierAddresses({ supplierCode, includeInactive: true });
    expect(left.map((a) => a.id)).toEqual([used.id]);
    yield* rpc.deleteSupplierAddress({ id: spare.id }).pipe(refusedAs("NotFound"));
  });

  it("renames a supplier and keeps its records", function* () {
    const code = zz("S");
    const taken = yield* fixtures.supplier();
    yield* rpc.createSupplier({ code, name: "Old Code Mill", city: "Testville" });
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
    yield* Effect.addFinalizer(() => sql`DELETE FROM quotes WHERE id = ${quote!.id}`);

    const newCode = zz("S");
    const renamed = yield* rpc.renameSupplier({ code, newCode });
    expect(renamed).toMatchObject({ code: newCode, name: "Old Code Mill", city: "Testville" });
    const typed = yield* sql<{ supplierCode: string; grade: string }>`
        SELECT inputs #>> '{board,custom,supplierCode}' AS "supplierCode",
               inputs #>> '{board,custom,grade}' AS grade
        FROM quotes WHERE id = ${quote!.id}
      `;
    expect(typed).toEqual([{ supplierCode: newCode, grade: "ZZ 32C" }]);
    yield* rpc.getSupplier({ code }).pipe(refusedAs("NotFound"));
    yield* rpc.renameSupplier({ code: newCode, newCode: taken }).pipe(refusedAs("AlreadyExists"));
  });
});
