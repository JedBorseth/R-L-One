import { describe, expect, it, layer } from "@effect/vitest";
import { type CustomerCode, CustomerRpcs, type IsoDate, StaffEmail } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CustomerHandlers } from "../src/customers/handlers.ts";
import { asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

const newCode = (prefix = "C") => zz(prefix) as CustomerCode;
const date = (s: string) => s as IsoDate;

layer(testLayer(CustomerHandlers))("customer RPCs", (it) => {
  it.effect("creates, lists and gets a customer", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = newCode();

      const created = yield* client.createCustomer({ code, name: "Test Co" });
      expect(created.name).toBe("Test Co");
      expect(created.accountType).toBe("customer");
      expect(created.currencyCode).toBe("CAD");
      expect(created.creditStatus).toBe("clear");

      const fetched = yield* client.getCustomer({ code });
      expect(fetched.code).toBe(code);
      expect(fetched.sales.lastContactOn).toBeNull();
      expect(fetched.sales.lastOrderOn).toBeNull();
      expect(fetched.country).toBe("CA");

      const newest = yield* client.listCustomers({});
      expect(newest.map((c) => c.code)).toContain(code);

      const found = yield* client.listCustomers({ search: code.toLowerCase() });
      expect(found.map((c) => c.code)).toEqual([code]);
    }),
  );

  it.effect("lets read-only staff list customers but not create them", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      yield* client.listCustomers({}).pipe(asRoles(["readonly"]));
      const error = yield* client
        .createCustomer({ code: newCode(), name: "Nope" })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(error).toMatchObject({ _tag: "Forbidden", permission: "sales.edit" });
    }),
  );

  it.effect("leaves an account's credit status, limit and terms to accounts", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = newCode();
      const sales = asRoles(["sales"]);
      const refusedNew = yield* client
        .createCustomer({ code: newCode(), name: "ZZ Nope", creditLimit: 5000 })
        .pipe(sales, Effect.flip);
      expect(refusedNew).toMatchObject({ _tag: "Forbidden", permission: "credit.edit" });
      yield* client.createCustomer({ code, name: "ZZ Terms" }).pipe(sales);
      yield* client
        .updateCustomer({ code, creditLimit: 1000, paymentTerms: "30 days net" })
        .pipe(asRoles(["accounts"]));

      // A form sends back what it opened with: sales save the rest of the account...
      const renamed = yield* client
        .updateCustomer({
          code,
          name: "ZZ Terms Two",
          creditStatus: "clear",
          creditLimit: 1000,
          paymentTerms: "30 days net",
        })
        .pipe(sales);
      expect(renamed).toMatchObject({ name: "ZZ Terms Two", creditLimit: 1000 });
      // ... and can't change the terms.
      for (const change of [
        { creditLimit: 9000 },
        { creditStatus: "refer" as const },
        { paymentTerms: "90 days" },
        { prepayOrders: 1 },
      ]) {
        const refused = yield* client.updateCustomer({ code, ...change }).pipe(sales, Effect.flip);
        expect(refused).toMatchObject({ _tag: "Forbidden", permission: "credit.edit" });
      }
      expect(yield* client.getCustomer({ code })).toMatchObject({
        creditLimit: 1000,
        creditStatus: "clear",
        paymentTerms: "30 days net",
      });
    }),
  );

  it.effect("creates a full account and refuses unknown codes", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const rep = yield* fixtures.referenceCode("rep", zz("R"));
      const tax = yield* fixtures.referenceCode("tax_code", zz("T"), { ratePct: 5 });
      const code = newCode();

      const created = yield* client.createCustomer({
        code,
        name: "Full Co",
        addressLines: ["1 Test Street", "Testville"],
        postcode: "V0V 0V0",
        repCode: rep,
        taxCode: tax,
        deliveryRestrictions: ["tail_lift", "booking_24h"],
        creditLimit: 2500.5,
        creditStatus: "refer",
        notes: "Line one\nLine two",
        city: "Testville",
        region: "BC",
      });
      expect(created.addressLines).toEqual(["1 Test Street", "Testville"]);
      expect(created.repCode).toBe(rep);
      expect(created.taxCode).toBe(tax);
      expect(created.deliveryRestrictions).toEqual(["tail_lift", "booking_24h"]);
      expect(created.creditLimit).toBe(2500.5);
      expect(created).toMatchObject({ city: "Testville", region: "BC", country: "CA" });

      const byRep = yield* client.listCustomers({ repCode: rep });
      expect(byRep.map((c) => c.code)).toEqual([code]);

      const error = yield* client
        .createCustomer({ code: newCode(), name: "Bad", repCode: "ZZNOSUCHREP" })
        .pipe(Effect.flip);
      expect(error).toMatchObject({ _tag: "UnknownReference", field: "repCode" });

      // Codes are checked in one query; the first bad field, in form order, is reported.
      const second = yield* client
        .createCustomer({
          code: newCode(),
          name: "Bad",
          repCode: rep,
          areaCode: "ZZNOSUCHAREA",
          taxCode: tax,
          zoneCode: "ZZNOSUCHZONE",
        })
        .pipe(Effect.flip);
      expect(second).toMatchObject({
        _tag: "UnknownReference",
        field: "areaCode",
        value: "ZZNOSUCHAREA",
      });
      // A valid code of the wrong kind is unknown too.
      const wrongKind = yield* client
        .createCustomer({ code: newCode(), name: "Bad", repCode: rep, zoneCode: rep })
        .pipe(Effect.flip);
      expect(wrongKind).toMatchObject({ _tag: "UnknownReference", field: "zoneCode" });
    }),
  );

  it.effect("patches an account and keeps fields it does not name", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const rep = yield* fixtures.referenceCode("rep", zz("R"));
      const code = newCode();
      yield* client.createCustomer({ code, name: "Before", repCode: rep, phone: "555-0100" });

      const updated = yield* client.updateCustomer({
        code,
        name: "After",
        repCode: null,
        inactive: true,
        noFurtherContact: true,
      });
      expect(updated.name).toBe("After");
      expect(updated.repCode).toBeNull();
      expect(updated.phone).toBe("555-0100");
      expect(updated.inactive).toBe(true);
      expect(updated.sales.noFurtherContact).toBe(true);

      const inactive = yield* client.listCustomers({ search: code, inactive: true });
      expect(inactive.map((c) => c.code)).toEqual([code]);
      const active = yield* client.listCustomers({ search: code, inactive: false });
      expect(active).toHaveLength(0);

      const missing = yield* client
        .updateCustomer({ code: newCode("NOPE"), name: "X" })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("CustomerNotFound");
    }),
  );

  it.effect("filters the list by the analysis codes, and by having none", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const tag = `ZZ Analysed ${zz("T")}`;
      const areaCode = yield* fixtures.referenceCode("area", zz("A"));
      const marketCode = yield* fixtures.referenceCode("market", zz("K"));
      const [filed, bare] = [newCode("F"), newCode("B")];
      yield* client.createCustomer({ code: filed, name: tag, areaCode, marketCode });
      yield* client.createCustomer({ code: bare, name: tag });
      const found = (filters: object) =>
        client
          .pageCustomers({ search: tag, limit: 50, ...filters })
          .pipe(Effect.map((page) => page.rows.map((c) => c.code)));
      expect(yield* found({ areaCodes: [areaCode] })).toEqual([filed]);
      expect(yield* found({ areaCodes: [""] })).toEqual([bare]);
      expect(yield* found({ areaCodes: [areaCode], marketCodes: [""] })).toEqual([]);
      expect([...(yield* found({ areaCodes: [areaCode, ""] }))].sort()).toEqual(
        [filed, bare].sort(),
      );
      expect(yield* found({ sectorCodes: [areaCode] })).toEqual([]);
    }),
  );

  it.effect("sets and clears an account's lapsed reason and no further contact", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const reason = yield* fixtures.referenceCode("lapsed_reason", zz("LR"));
      const code = newCode();
      yield* client.createCustomer({ code, name: "Lapsing" });

      const lapsed = yield* client.updateCustomer({
        code,
        noFurtherContact: true,
        lapsedReasonCode: reason,
      });
      expect(lapsed.sales).toMatchObject({ noFurtherContact: true, lapsedReasonCode: reason });

      // A save that names neither leaves both as they were.
      const kept = yield* client.updateCustomer({ code, name: "Lapsed" });
      expect(kept.sales).toMatchObject({ noFurtherContact: true, lapsedReasonCode: reason });

      const cleared = yield* client.updateCustomer({
        code,
        noFurtherContact: false,
        lapsedReasonCode: null,
      });
      expect(cleared.sales).toMatchObject({ noFurtherContact: false, lapsedReasonCode: null });

      const unknown = yield* client
        .updateCustomer({ code, lapsedReasonCode: zz("NO") })
        .pipe(Effect.flip);
      expect(unknown).toMatchObject({ _tag: "UnknownReference", field: "lapsedReasonCode" });
    }),
  );

  it.effect("keeps a customer's delivery terms, defaulting to our own truck", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = newCode();
      const created = yield* client.createCustomer({ code, name: "ZZ Deliveries" });
      expect(created).toMatchObject({
        deliveryMethod: "own_truck",
        deliveryWindow: "any",
        freightTerms: "prepaid",
        callAhead: false,
        callAheadNote: "",
      });
      const updated = yield* client.updateCustomer({
        code,
        deliveryMethod: "carrier",
        deliveryWindow: "13:00-16:30",
        freightTerms: "third_party",
        callAhead: true,
        callAheadNote: "Ask for the ZZ dock",
      });
      expect(updated).toMatchObject({
        deliveryMethod: "carrier",
        deliveryWindow: "13:00-16:30",
        freightTerms: "third_party",
        callAhead: true,
        callAheadNote: "Ask for the ZZ dock",
      });
    }),
  );

  it.effect("sets tax code, currency and PO required, on the account and at conversion", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
      const code = newCode();
      const created = yield* client.createCustomer({
        code,
        name: "Taxed Co",
        taxCode,
        currencyCode: "USD",
        poRequired: true,
      });
      expect([created.taxCode, created.currencyCode, created.poRequired]).toEqual([
        taxCode,
        "USD",
        true,
      ]);
      const cleared = yield* client.updateCustomer({ code, poRequired: false });
      expect([cleared.taxCode, cleared.poRequired]).toEqual([taxCode, false]);

      const prospect = newCode("P");
      yield* client.createCustomer({ code: prospect, name: "Untaxed", accountType: "prospect" });
      const unknown = yield* client
        .convertProspect({ code: prospect, overrideMissingChecks: true, taxCode: "ZZNONE" })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("UnknownReference");
      expect((yield* client.getCustomer({ code: prospect })).accountType).toBe("prospect");
      const converted = yield* client.convertProspect({
        code: prospect,
        overrideMissingChecks: true,
        taxCode,
        currencyCode: "USD",
      });
      expect([converted.accountType, converted.taxCode, converted.currencyCode]).toEqual([
        "customer",
        taxCode,
        "USD",
      ]);
    }),
  );

  it.effect("converts a prospect into a customer once", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = newCode("P");
      yield* client.createCustomer({
        code,
        name: "Prospect Co",
        accountType: "prospect",
      });

      const prospects = yield* client.listCustomers({ search: code, accountType: "prospect" });
      expect(prospects.map((c) => c.code)).toEqual([code]);

      yield* client.recordOnboardingCheck({
        code,
        check: "new_customer_form",
        receivedOn: date("2026-12-10"),
      });
      yield* client.recordOnboardingCheck({
        code,
        check: "credit_application",
        receivedOn: date("2026-12-11"),
      });

      const converted = yield* client.convertProspect({ code });
      expect(converted.accountType).toBe("customer");
      expect(converted.onboarding.convertedAt).toBeInstanceOf(Date);
      expect(converted.onboarding.convertedBy).toBe(testUser.name);
      expect(converted.onboarding.convertedWithoutChecks).toBe(false);

      const again = yield* client.convertProspect({ code }).pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");
      const missing = yield* client.convertProspect({ code: newCode("NOPE") }).pipe(Effect.flip);
      expect(missing._tag).toBe("CustomerNotFound");
    }),
  );

  it.effect("records the checks before conversion and warns while one is missing", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = newCode("P");
      yield* client.createCustomer({ code, name: "Checks Co", accountType: "prospect" });

      const form = yield* client.recordOnboardingCheck({
        code,
        check: "new_customer_form",
        receivedOn: date("2026-12-12"),
      });
      expect(form.onboarding.newCustomerForm).toEqual({
        receivedOn: "2026-12-12",
        recordedBy: testUser.name,
      });
      expect(form.onboarding.creditApplication).toBeNull();

      const refused = yield* client.convertProspect({ code }).pipe(Effect.flip);
      expect(refused._tag).toBe("ProspectChecksMissing");
      if (refused._tag === "ProspectChecksMissing") {
        expect(refused.missing).toEqual(["credit_application"]);
      }
      expect((yield* client.getCustomer({ code })).accountType).toBe("prospect");

      const cleared = yield* client.recordOnboardingCheck({
        code,
        check: "new_customer_form",
        receivedOn: null,
      });
      expect(cleared.onboarding.newCustomerForm).toBeNull();
      const both = yield* client.convertProspect({ code }).pipe(Effect.flip);
      if (both._tag === "ProspectChecksMissing") {
        expect(both.missing).toEqual(["new_customer_form", "credit_application"]);
      } else {
        expect.fail(`expected ProspectChecksMissing, got ${both._tag}`);
      }

      const overridden = yield* client.convertProspect({ code, overrideMissingChecks: true });
      expect(overridden.accountType).toBe("customer");
      expect(overridden.onboarding.convertedWithoutChecks).toBe(true);

      const nobody = yield* client
        .recordOnboardingCheck({
          code: newCode("NOPE"),
          check: "credit_application",
          receivedOn: null,
        })
        .pipe(Effect.flip);
      expect(nobody._tag).toBe("CustomerNotFound");
    }),
  );

  it.effect("converts a prospect under a new code, carrying its flags and contacts", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = newCode("P");
      const target = newCode("C");
      yield* client.createCustomer({
        code,
        name: "Export Prospect",
        accountType: "prospect",
        homeOrExport: "export",
        cashAccount: true,
        applyDeliveryCharge: true,
      });
      yield* client.createContact({ customerCode: code, surname: "Buyer" });

      const taken = (yield* fixtures.customer()) as CustomerCode;
      const clash = yield* client
        .convertProspect({ code, newCode: taken, overrideMissingChecks: true })
        .pipe(Effect.flip);
      expect(clash._tag).toBe("CustomerCodeTaken");
      expect((yield* client.getCustomer({ code })).accountType).toBe("prospect");

      const converted = yield* client.convertProspect({
        code,
        newCode: target,
        overrideMissingChecks: true,
      });
      expect(converted.code).toBe(target);
      expect(converted.accountType).toBe("customer");
      expect([
        converted.homeOrExport,
        converted.cashAccount,
        converted.applyDeliveryCharge,
      ]).toEqual(["export", true, true]);
      const contacts = yield* client.listContacts({ customerCode: target });
      expect(contacts.map((c) => c.surname)).toEqual(["Buyer"]);
      const old = yield* client.getCustomer({ code }).pipe(Effect.flip);
      expect(old._tag).toBe("CustomerNotFound");

      const [summary] = yield* client.listCustomers({ search: target });
      expect(summary?.cashAccount).toBe(true);
      const home = yield* client.updateCustomer({
        code: target,
        homeOrExport: "home",
        cashAccount: false,
      });
      expect([home.homeOrExport, home.cashAccount, home.applyDeliveryCharge]).toEqual([
        "home",
        false,
        true,
      ]);
    }),
  );

  it.effect("maintains contacts and refuses to delete one an item names", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = (yield* fixtures.customer()) as CustomerCode;

      const smith = yield* client.createContact({
        customerCode: code,
        surname: "Smith",
        forename: "Pat",
        salutation: "Dr",
        email: "pat@example.test",
      });
      const jones = yield* client.createContact({ customerCode: code, surname: "Jones" });
      expect(smith.excludeFromMailshots).toBe(false);
      expect([smith.salutation, jones.salutation]).toEqual(["Dr", ""]);
      expect([smith.position, smith.fax]).toEqual(["", ""]);
      const placed = yield* client.updateContact({
        id: jones.id,
        salutation: "Ms",
        position: "Goods in",
        fax: "555-0177",
      });
      expect([placed.salutation, placed.position, placed.fax]).toEqual([
        "Ms",
        "Goods in",
        "555-0177",
      ]);

      const renamed = yield* client.updateContact({ id: smith.id, surname: "Smyth" });
      expect(renamed.surname).toBe("Smyth");
      expect(renamed.email).toBe("pat@example.test");

      const contacts = yield* client.listContacts({ customerCode: code });
      expect(contacts.map((c) => c.surname)).toEqual(["Jones", "Smyth"]);

      yield* client.deleteContact({ id: jones.id });
      const gone = yield* client.deleteContact({ id: jones.id }).pipe(Effect.flip);
      expect(gone._tag).toBe("NotFound");

      const { specVersionId } = yield* fixtures.spec(code);
      yield* sql`UPDATE spec_versions SET contact_id = ${smith.id} WHERE id = ${specVersionId}`;
      const named = yield* client.deleteContact({ id: smith.id }).pipe(Effect.flip);
      expect(named._tag).toBe("InvalidState");

      const noCustomer = yield* client
        .createContact({ customerCode: newCode("NOPE"), surname: "X" })
        .pipe(Effect.flip);
      expect(noCustomer._tag).toBe("CustomerNotFound");
    }),
  );

  it.effect("numbers delivery addresses and keeps one default", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = (yield* fixtures.customer()) as CustomerCode;
      const deliveryCode = yield* fixtures.referenceCode("delivery_code", zz("D"), {
        price: 25,
        priceUnit: "PAL",
      });

      const first = yield* client.createDeliveryAddress({
        customerCode: code,
        name: "Warehouse",
        shortName: "Dock",
        addressLines: ["2 Dock Road"],
        isDefault: true,
        deliveryCode,
        deliveryRestrictions: ["short_vehicle"],
      });
      const second = yield* client.createDeliveryAddress({
        customerCode: code,
        name: "Plant",
        isDefault: true,
      });
      expect([first.number, second.number]).toEqual([1, 2]);
      expect(first.deliveryCode).toBe(deliveryCode);
      // OrderlineBOX's short name; an address without one has "".
      expect([first.shortName, second.shortName]).toEqual(["Dock", ""]);
      const renamed = yield* client.updateDeliveryAddress({ id: second.id, shortName: "Plant 2" });
      expect(renamed.shortName).toBe("Plant 2");

      // A blind BOL prints only the address's name, so one that always goes blind needs one.
      const blind = yield* client.updateDeliveryAddress({ id: second.id, alwaysBlind: true });
      expect(blind.alwaysBlind).toBe(true);
      const unnamed = yield* client
        .updateDeliveryAddress({ id: second.id, name: "" })
        .pipe(Effect.flip);
      expect(unnamed._tag).toBe("ValidationFailed");

      const listed = yield* client.listDeliveryAddresses({ customerCode: code });
      expect(listed.map((a) => [a.number, a.isDefault])).toEqual([
        [1, false],
        [2, true],
      ]);

      yield* client.updateDeliveryAddress({ id: first.id, active: false });
      const active = yield* client.listDeliveryAddresses({ customerCode: code });
      expect(active.map((a) => a.number)).toEqual([2]);
      const all = yield* client.listDeliveryAddresses({
        customerCode: code,
        includeInactive: true,
      });
      expect(all.map((a) => a.number)).toEqual([1, 2]);

      const badCode = yield* client
        .updateDeliveryAddress({ id: second.id, zoneCode: "ZZNOZONE" })
        .pipe(Effect.flip);
      expect(badCode).toMatchObject({ _tag: "UnknownReference", field: "zoneCode" });
      const missing = yield* client
        .updateDeliveryAddress({ id: 2_000_000_000, name: "X" })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("puts a delivery address in the country of its province or state", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = (yield* fixtures.customer()) as CustomerCode;

      // A US state with no country given is in the US, not the CA an address starts as.
      const yard = yield* client.createDeliveryAddress({
        customerCode: code,
        name: "ZZ Yard",
        region: "WA",
      });
      expect(yard.country).toBe("US");
      const plant = yield* client.createDeliveryAddress({
        customerCode: code,
        name: "ZZ Plant",
        region: "ON",
      });
      expect(plant.country).toBe("CA");
      // With no province or state it is Canadian, as before.
      const bare = yield* client.createDeliveryAddress({ customerCode: code, name: "ZZ Bare" });
      expect(bare.country).toBe("CA");

      // A state given with the other country is refused, and nothing is added.
      const wrong = yield* client
        .createDeliveryAddress({
          customerCode: code,
          name: "ZZ Wrong",
          region: "WA",
          country: "CA",
        })
        .pipe(Effect.flip);
      expect(wrong).toMatchObject({
        _tag: "ValidationFailed",
        message: "WA is a US state: the country is US",
      });
      // So is a name cut to two letters, on an address and on an account.
      const cut = yield* client
        .createDeliveryAddress({ customerCode: code, name: "ZZ Cut", region: "BR" })
        .pipe(Effect.flip);
      expect(cut._tag).toBe("ValidationFailed");
      const cutAccount = yield* client
        .createCustomer({ code: newCode(), name: "ZZ Cut Co", region: "BR", country: "CA" })
        .pipe(Effect.flip);
      expect(cutAccount._tag).toBe("ValidationFailed");
      const listed = yield* client.listDeliveryAddresses({ customerCode: code });
      expect(listed.map((a) => a.name)).toEqual(["ZZ Yard", "ZZ Plant", "ZZ Bare"]);

      // An address moved to another province or state takes its country.
      const moved = yield* client.updateDeliveryAddress({ id: plant.id, region: "NY" });
      expect([moved.region, moved.country]).toEqual(["NY", "US"]);
      // A country sent on its own is checked against the state on file.
      const back = yield* client
        .updateDeliveryAddress({ id: plant.id, country: "CA" })
        .pipe(Effect.flip);
      expect(back).toMatchObject({
        _tag: "ValidationFailed",
        message: "NY is a US state: the country is US",
      });
      const home = yield* client.updateDeliveryAddress({
        id: plant.id,
        region: "BC",
        country: "CA",
      });
      expect([home.region, home.country]).toEqual(["BC", "CA"]);
      // Any other change leaves the country alone.
      const renamed = yield* client.updateDeliveryAddress({ id: yard.id, name: "ZZ Yard 2" });
      expect([renamed.name, renamed.country]).toEqual(["ZZ Yard 2", "US"]);

      // The ship-to entered with a new account follows the same rule.
      const account = newCode();
      yield* client.createCustomer({
        code: account,
        name: "ZZ Stateside Co",
        shipTo: { name: "ZZ Dock", region: "OR" },
      });
      const [dock] = yield* client.listDeliveryAddresses({ customerCode: account });
      expect([dock?.region, dock?.country]).toEqual(["OR", "US"]);
    }),
  );

  it.effect("opens an account with a separate ship-to as its default delivery address", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = newCode();
      const created = yield* client.createCustomer({
        code,
        name: "Bill Co",
        addressLines: ["1 Office Road"],
        city: "Billtown",
        region: "BC",
        postcode: "V1V 1V1",
        shipTo: {
          name: "Bill Co warehouse",
          addressLines: ["9 Dock Lane"],
          city: "Shiptown",
          region: "AB",
          postcode: "T2T 2T2",
        },
      });
      // The account keeps the billing address; the ship-to is delivery address #1, the default.
      expect(created.postcode).toBe("V1V 1V1");
      const addresses = yield* client.listDeliveryAddresses({ customerCode: code });
      expect(addresses.map((a) => [a.number, a.name, a.postcode, a.region, a.isDefault])).toEqual([
        [1, "Bill Co warehouse", "T2T 2T2", "AB", true],
      ]);

      // Without one, goods go to the billing address: no delivery address is made.
      const plain = newCode();
      yield* client.createCustomer({ code: plain, name: "Plain Co", postcode: "V2V 2V2" });
      expect(yield* client.listDeliveryAddresses({ customerCode: plain })).toEqual([]);

      // A taken code opens nothing, the ship-to included.
      const error = yield* client
        .createCustomer({ code, name: "Again", shipTo: { name: "Elsewhere" } })
        .pipe(Effect.flip);
      expect(error._tag).toBe("CustomerCodeTaken");
      expect(yield* client.listDeliveryAddresses({ customerCode: code })).toHaveLength(1);
    }),
  );

  it.effect("saves a new account's buyer as its first contact, or neither of them", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = newCode();
      const created = yield* client.createCustomer({
        code,
        name: "Buying Co",
        phone: "555-0100",
        email: "office@zz.example",
        buyer: { name: " Zoe Anne  Zedson ", email: "zoe@zz.example", phone: "555-0123" },
      });
      // The account's own phone and email stay the company's.
      expect([created.phone, created.email]).toEqual(["555-0100", "office@zz.example"]);
      const contacts = yield* client.listContacts({ customerCode: code });
      expect(contacts).toHaveLength(1);
      expect(contacts[0]).toMatchObject({
        forename: "Zoe Anne",
        surname: "Zedson",
        jobTitle: "Buyer",
        email: "zoe@zz.example",
        phone: "555-0123",
      });

      // One word is a surname; without a buyer there is no contact.
      const single = newCode();
      yield* client.createCustomer({ code: single, name: "Short Co", buyer: { name: "Zed" } });
      expect(yield* client.listContacts({ customerCode: single })).toMatchObject([
        { forename: "", surname: "Zed", jobTitle: "Buyer", email: "", phone: "" },
      ]);
      const none = newCode();
      yield* client.createCustomer({ code: none, name: "Quiet Co" });
      expect(yield* client.listContacts({ customerCode: none })).toEqual([]);

      // A buyer the database refuses (Postgres text can't hold a NUL) leaves no account either.
      const failed = newCode();
      const exit = yield* client
        .createCustomer({
          code: failed,
          name: "Failed Co",
          shipTo: { name: "Failed Co warehouse" },
          buyer: { name: "Zed", email: "zed\u0000@zz.example" },
        })
        .pipe(Effect.exit);
      expect(exit._tag).toBe("Failure");
      const missing = yield* client.getCustomer({ code: failed }).pipe(Effect.flip);
      expect(missing._tag).toBe("CustomerNotFound");
    }),
  );

  it.effect("gives each delivery address its own contact", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = newCode();
      yield* client.createCustomer({
        code,
        name: "Two Docks Co",
        shipTo: { name: "North dock", contactName: "Zed North", contactEmail: "north@zz.example" },
      });
      const south = yield* client.createDeliveryAddress({
        customerCode: code,
        name: "South dock",
        phone: "555-0102",
        contactName: "Zed South",
        contactEmail: "south@zz.example",
      });
      expect(south).toMatchObject({ contactName: "Zed South", contactEmail: "south@zz.example" });
      const plain = yield* client.createDeliveryAddress({ customerCode: code, name: "Yard" });
      expect([plain.contactName, plain.contactEmail]).toEqual(["", ""]);

      // Changing one leaves the others, and the fields not given, alone.
      yield* client.updateDeliveryAddress({ id: south.id, contactName: "Zed West" });
      const listed = yield* client.listDeliveryAddresses({ customerCode: code });
      expect(listed.map((a) => [a.name, a.contactName, a.contactEmail, a.phone])).toEqual([
        ["North dock", "Zed North", "north@zz.example", ""],
        ["South dock", "Zed West", "south@zz.example", "555-0102"],
        ["Yard", "", "", ""],
      ]);
    }),
  );

  it.effect("raises, completes and follows up CRM tasks", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = (yield* fixtures.customer()) as CustomerCode;
      const other = yield* fixtures.customer();
      const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
      const user = `${zz("U").toLowerCase()}@rlpackaging.ca`;
      const { specNo } = yield* fixtures.spec(code);
      const { specNo: otherSpecNo } = yield* fixtures.spec(other);

      const accountTask = yield* client.createCrmTask({
        customerCode: code,
        taskTypeCode: taskType,
        assignedTo: user,
        dueOn: date("2027-02-01"),
        notes: "Call about the spring range",
      });
      expect(accountTask.specNo).toBeNull();
      expect(accountTask.customerName).toBe("Test Customer");

      const specTask = yield* client.createCrmTask({
        customerCode: code,
        specNo,
        taskTypeCode: taskType,
        assignedTo: user,
        dueOn: date("2027-01-10"),
        ratingPct: 50,
      });
      expect(specTask.specNo).toBe(specNo);

      const wrongSpec = yield* client
        .createCrmTask({
          customerCode: code,
          specNo: otherSpecNo,
          taskTypeCode: taskType,
          dueOn: date("2027-01-10"),
        })
        .pipe(Effect.flip);
      expect(wrongSpec._tag).toBe("ValidationFailed");
      const badType = yield* client
        .createCrmTask({ customerCode: code, taskTypeCode: "ZZNOTYPE", dueOn: date("2027-01-10") })
        .pipe(Effect.flip);
      expect(badType._tag).toBe("UnknownReference");

      // "My CRM": open tasks of one user, earliest due first.
      const mine = yield* client.listCrmTasks({ assignedTo: user });
      expect(mine.map((t) => t.id)).toEqual([specTask.id, accountTask.id]);

      const moved = yield* client.updateCrmTask({ id: accountTask.id, dueOn: date("2027-01-05") });
      expect(moved.dueOn).toBe("2027-01-05");
      expect(moved.notes).toBe("Call about the spring range");

      const done = yield* client.completeCrmTask({
        id: specTask.id,
        completionNote: "Spoke to buyer",
        followUp: { taskTypeCode: taskType, dueOn: date("2027-03-01"), notes: "Chase decision" },
      });
      expect(done.completed.completedAt).toBeInstanceOf(Date);
      expect(done.completed.completionNote).toBe("Spoke to buyer");
      expect(done.followUp).toMatchObject({
        customerCode: code,
        specNo,
        assignedTo: user,
        dueOn: "2027-03-01",
        ratingPct: 50,
        completedAt: null,
      });

      const open = yield* client.listCrmTasks({ assignedTo: user });
      expect(open.map((t) => t.id)).toEqual([accountTask.id, done.followUp!.id]);
      const completed = yield* client.listCrmTasks({ assignedTo: user, status: "completed" });
      expect(completed.map((t) => t.id)).toEqual([specTask.id]);
      const bySpec = yield* client.listCrmTasks({ specNo, status: "all" });
      expect(bySpec).toHaveLength(2);

      const readOnly = yield* client
        .updateCrmTask({ id: specTask.id, notes: "Too late" })
        .pipe(Effect.flip);
      expect(readOnly._tag).toBe("InvalidState");
      const twice = yield* client.completeCrmTask({ id: specTask.id }).pipe(Effect.flip);
      expect(twice._tag).toBe("InvalidState");

      // A bad follow-up type rolls the completion back.
      const badFollowUp = yield* client
        .completeCrmTask({
          id: accountTask.id,
          followUp: { taskTypeCode: "ZZNOTYPE", dueOn: date("2027-04-01") },
        })
        .pipe(Effect.flip);
      expect(badFollowUp._tag).toBe("UnknownReference");
      const stillOpen = yield* client.listCrmTasks({ assignedTo: user });
      expect(stillOpen.map((t) => t.id)).toContain(accountTask.id);

      // Unassigned on create means the signed-in member of staff; only staff emails fit.
      const own = yield* client.createCrmTask({
        customerCode: code,
        taskTypeCode: taskType,
        dueOn: date("2027-05-01"),
      });
      expect(own.assignedTo).toBe(testUser.email);

      // A task raised by mistake is deleted; a completed one is history and stays.
      yield* client.deleteCrmTask({ id: own.id });
      const afterDelete = yield* client.listCrmTasks({ customerCode: code, status: "all" });
      expect(afterDelete.map((t) => t.id)).not.toContain(own.id);
      expect((yield* client.deleteCrmTask({ id: own.id }).pipe(Effect.flip))._tag).toBe("NotFound");
      const kept = yield* client.deleteCrmTask({ id: specTask.id }).pipe(Effect.flip);
      expect(kept).toMatchObject({ _tag: "InvalidState" });
    }),
  );

  it.effect("completing an item's task can set the item live or dead", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = (yield* fixtures.customer()) as CustomerCode;
      const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
      const lost = yield* fixtures.referenceCode("lost_reason", zz("L"));
      const winning = yield* fixtures.spec(code, { status: "approved" });
      const losing = yield* fixtures.spec(code, { status: "unapproved" });
      const task = (specNo?: string) =>
        client.createCrmTask({
          customerCode: code,
          taskTypeCode: taskType,
          dueOn: date("2027-01-10"),
          ...(specNo === undefined ? {} : { specNo: specNo as never }),
        });
      const statusOf = (specId: number) =>
        sql<{ status: string; lost: string | null }>`
          SELECT status, lost_reason_code AS lost FROM spec_versions WHERE spec_id = ${specId}
        `.pipe(
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      // Live (action E): an approved item goes live with the task.
      const won = yield* task(winning.specNo);
      const live = yield* client.completeCrmTask({ id: won.id, specStatus: "live" });
      expect(live.specStatus).toBe("live");
      expect(live.completed.completedAt).toBeInstanceOf(Date);
      expect((yield* statusOf(winning.specId)).status).toBe("live");

      // Dead (action B), with its lost reason.
      const gone = yield* task(losing.specNo);
      const dead = yield* client.completeCrmTask({
        id: gone.id,
        specStatus: "dead",
        lostReasonCode: lost,
      });
      expect(dead.specStatus).toBe("dead");
      expect(yield* statusOf(losing.specId)).toEqual({ status: "dead", lost });

      // A refused status change leaves the task open: a dead item cannot go live.
      const again = yield* task(losing.specNo);
      const refused = yield* client
        .completeCrmTask({ id: again.id, specStatus: "live" })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");
      const [stillOpen] = yield* client.listCrmTasks({ specNo: losing.specNo as never });
      expect(stillOpen?.id).toBe(again.id);

      // An account task has no item to change; nor does a lost reason fit without dead.
      const account = yield* task();
      const noSpec = yield* client
        .completeCrmTask({ id: account.id, specStatus: "dead" })
        .pipe(Effect.flip);
      expect(noSpec._tag).toBe("ValidationFailed");
      const stray = yield* client
        .completeCrmTask({ id: account.id, lostReasonCode: lost })
        .pipe(Effect.flip);
      expect(stray._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("lists when each account was last contacted and is next due, and sorts by them", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const tag = zz("SEEN");
      const make = (name: string) =>
        Effect.map(
          client.createCustomer({ code: newCode(), name: `${tag} ${name}` }),
          (c) => c.code,
        );
      const never = yield* make("never");
      const lately = yield* make("lately");
      const longAgo = yield* make("long ago");
      const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
      const contacted = (customerCode: CustomerCode, on: string) =>
        client.logCustomerActivity({ customerCode, occurredOn: date(on), notes: "ZZ call" });
      yield* contacted(lately, "2026-06-01");
      yield* contacted(lately, "2026-11-02");
      yield* contacted(longAgo, "2026-01-05");
      const due = (customerCode: CustomerCode, on: string) =>
        client.createCrmTask({ customerCode, taskTypeCode: taskType, dueOn: date(on) });
      yield* due(longAgo, "2027-03-01");
      const done = yield* due(longAgo, "2027-01-01");
      yield* client.completeCrmTask({ id: done.id });
      yield* due(lately, "2027-02-01");

      const sorted = (by: "lastContact" | "nextFollowUp", desc = false) =>
        Effect.gen(function* () {
          const input = { search: tag, sort: { by, desc }, limit: 2 } as const;
          const first = yield* client.pageCustomers(input);
          const rest = yield* client.pageCustomers({ ...input, after: first.next! });
          return [...first.rows, ...rest.rows].map((c) => [
            c.code,
            c.lastContactOn,
            c.nextFollowUpOn,
          ]);
        });
      const rows = {
        never: [never, null, null],
        lately: [lately, "2026-11-02", "2027-02-01"],
        longAgo: [longAgo, "2026-01-05", "2027-03-01"],
      };
      // One with nothing in the column comes last, whichever way the list is sorted.
      expect(yield* sorted("lastContact")).toEqual([rows.longAgo, rows.lately, rows.never]);
      expect(yield* sorted("lastContact", true)).toEqual([rows.lately, rows.longAgo, rows.never]);
      expect(yield* sorted("nextFollowUp", true)).toEqual([rows.longAgo, rows.lately, rows.never]);
      expect(yield* sorted("nextFollowUp")).toEqual([rows.lately, rows.longAgo, rows.never]);
    }),
  );

  it.effect("logs contacts and derives the last contact, quote and order dates", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const code = (yield* fixtures.customer()) as CustomerCode;
      const outcome = yield* fixtures.referenceCode("outcome", zz("O"));
      const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
      const smith = yield* client.createContact({ customerCode: code, surname: "Smith" });
      const other = yield* fixtures.customer();
      const stranger = yield* client.createContact({
        customerCode: other as CustomerCode,
        surname: "Stranger",
      });

      const first = yield* client.logCustomerActivity({
        customerCode: code,
        occurredOn: date("2026-11-02"),
        contactId: smith.id,
        outcomeCode: outcome,
        notes: "Sample sent",
      });
      expect(first.activity).toMatchObject({
        customerCode: code,
        occurredOn: "2026-11-02",
        contactId: smith.id,
        outcomeCode: outcome,
        notes: "Sample sent",
        loggedBy: testUser.name,
      });
      expect(first.followUp).toBeNull();

      const second = yield* client.logCustomerActivity({
        customerCode: code,
        occurredOn: date("2026-12-01"),
        notes: "Rang about pricing",
        followUp: { taskTypeCode: taskType, dueOn: date("2027-01-12") },
      });
      expect(second.followUp).toMatchObject({
        customerCode: code,
        assignedTo: testUser.email,
        dueOn: "2027-01-12",
      });

      // The log keeps every contact, newest first; the account shows the latest.
      const log = yield* client.listCustomerActivities({ customerCode: code });
      expect(log.map((a) => a.id)).toEqual([second.activity.id, first.activity.id]);
      const account = yield* client.getCustomer({ code });
      expect(account.sales.lastContactOn).toBe("2026-12-01");
      expect(account.sales.potentialValue).toBe(0);

      // The account's potential value adds up its current specs'.
      const db = yield* SqlClient.SqlClient;
      const a = yield* fixtures.spec(code);
      const b = yield* fixtures.spec(code);
      yield* db`UPDATE specs SET potential_value = 1200.5 WHERE item_no = ${a.specNo}`;
      yield* db`UPDATE specs SET potential_value = 800 WHERE item_no = ${b.specNo}`;
      expect((yield* client.getCustomer({ code })).sales.potentialValue).toBe(2000.5);
      yield* db`UPDATE specs SET archived = true WHERE item_no = ${b.specNo}`;
      expect((yield* client.getCustomer({ code })).sales.potentialValue).toBe(1200.5);

      const wrongContact = yield* client
        .logCustomerActivity({
          customerCode: code,
          occurredOn: date("2026-12-02"),
          contactId: stranger.id,
        })
        .pipe(Effect.flip);
      expect(wrongContact._tag).toBe("ValidationFailed");
      const badOutcome = yield* client
        .logCustomerActivity({
          customerCode: code,
          occurredOn: date("2026-12-02"),
          outcomeCode: "ZZNOOUT",
        })
        .pipe(Effect.flip);
      expect(badOutcome).toMatchObject({ _tag: "UnknownReference", field: "outcomeCode" });
      const missing = yield* client
        .logCustomerActivity({ customerCode: newCode("NOPE"), occurredOn: date("2026-12-02") })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("CustomerNotFound");

      // An order sets its date. An item's versions, which the import wrote, are no quotes.
      const sql = yield* SqlClient.SqlClient;
      yield* fixtures.spec(code);
      yield* sql`
        INSERT INTO sales_orders (order_no, customer_code, order_date)
        VALUES (next_number('sales_order'), ${code}, '2026-12-05')
      `;
      const withOrder = yield* client.getCustomer({ code });
      expect(withOrder.sales.lastOrderOn).toBe("2026-12-05");
      expect(withOrder.sales.lastQuoteOn).toBeNull();
    }),
  );

  it.effect("dates the last quote by the newest quote written for the account", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const sql = yield* SqlClient.SqlClient;
      const code = (yield* fixtures.customer()) as CustomerCode;
      const { specVersionId } = yield* fixtures.spec(code);
      const last = client
        .getCustomer({ code })
        .pipe(Effect.map((customer) => customer.sales.lastQuoteOn));
      const first = 800_000_000 + Math.floor(Math.random() * 99_999_000);
      const quote = (n: number, quoteDate: string, columns: Record<string, unknown> = {}) =>
        sql<{ id: number }>`
          INSERT INTO quotes ${sql.insert({
            quote_no: first + n,
            quote_type: "custom",
            customer_code: code,
            quote_date: quoteDate,
            ...columns,
          })} RETURNING id
        `.pipe(Effect.map((rows) => rows[0]!.id));

      yield* quote(1, "2026-12-29");
      const newest = yield* quote(2, "2026-12-30");
      yield* quote(3, "2026-12-28", { status: "lost" });
      expect(yield* last).toBe("2026-12-30");

      // An import counts once somebody has checked it.
      const imported = yield* quote(4, "2026-12-31", {
        ai_source_file: "ZZ old quote.pdf",
        ai_converted_at: new Date(),
        ai_confidence: "low",
      });
      expect(yield* last).toBe("2026-12-30");
      yield* sql`UPDATE quotes SET ai_reviewed_at = now() WHERE id = ${imported}`;
      expect(yield* last).toBe("2026-12-31");

      // An old item filled in again counts once it is sent, not when it is applied to the item.
      const rebuild = yield* quote(5, "2027-01-02", {
        rebuild_spec_version_id: specVersionId,
        status: "won",
      });
      expect(yield* last).toBe("2026-12-31");
      yield* sql`INSERT INTO quote_sends (quote_id) VALUES (${rebuild})`;
      expect(yield* last).toBe("2027-01-02");

      // One deleted is gone.
      yield* sql`DELETE FROM quotes WHERE id IN (${rebuild}, ${imported}, ${newest})`;
      expect(yield* last).toBe("2026-12-29");
    }),
  );

  it.effect("renames an account and carries its records with it", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const sql = yield* SqlClient.SqlClient;
      const code = (yield* fixtures.customer()) as CustomerCode;
      const taken = (yield* fixtures.customer()) as CustomerCode;
      yield* client.createContact({ customerCode: code, surname: "Smith" });
      const { specId } = yield* fixtures.spec(code);

      const newCodeValue = newCode("R");
      const renamed = yield* client.renameCustomer({ code, newCode: newCodeValue });
      expect(renamed.code).toBe(newCodeValue);
      const contacts = yield* client.listContacts({ customerCode: newCodeValue });
      expect(contacts.map((c) => c.surname)).toEqual(["Smith"]);
      const specs = yield* sql<{ customerCode: string }>`
        SELECT customer_code AS "customerCode" FROM specs WHERE id = ${specId}
      `;
      expect(specs[0]!.customerCode).toBe(newCodeValue);
      const gone = yield* client.getCustomer({ code }).pipe(Effect.flip);
      expect(gone._tag).toBe("CustomerNotFound");

      const clash = yield* client
        .renameCustomer({ code: newCodeValue, newCode: taken })
        .pipe(Effect.flip);
      expect(clash._tag).toBe("CustomerCodeTaken");
      const missing = yield* client
        .renameCustomer({ code: newCode("NOPE"), newCode: newCode("R") })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("CustomerNotFound");
    }),
  );

  it.effect("renames an account a deleted item and a past recost name", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const sql = yield* SqlClient.SqlClient;
      const code = (yield* fixtures.customer()) as CustomerCode;
      // The deleted items list keeps the code as plain text: a trigger moves it.
      yield* sql`
        INSERT INTO spec_deletions (item_no, customer_code, versions, snapshot, reason)
        VALUES (${zz("D")}, ${code}, 1, '{}'::jsonb, 'ZZ rename')
      `;
      // A past recost names the account in its scope and in its heading.
      const [recost] = yield* sql<{ id: number }>`
        INSERT INTO spec_recosts (scope, scope_label, reason)
        VALUES (jsonb_build_object('customerCode', ${code}::text),
                ${`Items that belong to ${code} ZZ Renamed`}, 'ZZ rename')
        RETURNING id
      `;

      const renamed = yield* client.renameCustomer({ code, newCode: newCode("R") });
      const count = (c: string) => sql<{ deletions: number }>`
        SELECT (SELECT count(*)::int FROM spec_deletions WHERE customer_code = ${c}) AS deletions
      `;
      expect((yield* count(renamed.code))[0]).toEqual({ deletions: 1 });
      expect((yield* count(code))[0]).toEqual({ deletions: 0 });
      const heading = yield* sql<{ customerCode: string; label: string }>`
        SELECT scope ->> 'customerCode' AS "customerCode", scope_label AS label
        FROM spec_recosts WHERE id = ${recost!.id}
      `;
      expect(heading).toEqual([
        { customerCode: renamed.code, label: `Items that belong to ${renamed.code} ZZ Renamed` },
      ]);
    }),
  );

  it.effect("has every foreign key to an account code follow a rename", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // A table that names a customer or supplier declares its key ON UPDATE CASCADE, or
      // `renameCustomer` and `renameSupplier` are refused for an account it names.
      const stuck = yield* sql<{ key: string }>`
        SELECT conrelid::regclass::text || '.' || conname AS key
        FROM pg_constraint
        WHERE contype = 'f'
          AND confrelid IN ('customers'::regclass, 'suppliers'::regclass)
          AND confupdtype <> 'c'
      `;
      expect(
        stuck.map((r) => r.key),
        "declare these foreign keys ON UPDATE CASCADE in the migration that adds them",
      ).toEqual([]);
    }),
  );

  it.effect("stamps who created an account", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(CustomerRpcs);
      const sql = yield* SqlClient.SqlClient;
      const code = newCode();
      yield* client.createCustomer({ code, name: "Stamped" });
      const rows = yield* sql<{ createdBy: string }>`
        SELECT created_by AS "createdBy" FROM customers WHERE code = ${code}
      `;
      expect(rows[0]!.createdBy).toBe(testUser.id);
    }),
  );
});

describe("schema", () => {
  it("assigns CRM tasks to staff emails only", () => {
    expect(Schema.is(StaffEmail)("zz-rep@rlpackaging.ca")).toBe(true);
    expect(Schema.is(StaffEmail)("someone@example.com")).toBe(false);
    expect(Schema.is(StaffEmail)("JB")).toBe(false);
  });
});
