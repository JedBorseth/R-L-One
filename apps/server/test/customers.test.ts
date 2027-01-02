import { describe, expect, it } from "@effect/vitest";
import { type CustomerCode, StaffEmail } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { salesOrder } from "./records.ts";
import {
  asRoles,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  suite,
  testUser,
  update,
  zz,
} from "./support.ts";

const newCode = (prefix = "C") => zz(prefix) as CustomerCode;

/** A new prospect; gives its code. */
const prospect = (more: Partial<Parameters<typeof rpc.createCustomer>[0]> = {}) =>
  rpc
    .createCustomer({ code: newCode("P"), name: "Prospect Co", accountType: "prospect", ...more })
    .pipe(Effect.map((account) => account.code));

type Check = Parameters<typeof rpc.recordOnboardingCheck>[0]["check"];
const received = (code: CustomerCode, check: Check, on: string | null) =>
  rpc.recordOnboardingCheck({ code, check, receivedOn: on === null ? null : day(on) });

type Address = Parameters<typeof rpc.createDeliveryAddress>[0];
const address = (customerCode: CustomerCode, name: string, more: Partial<Address> = {}) =>
  rpc.createDeliveryAddress({ customerCode, name, ...more });

type CrmTask = Parameters<typeof rpc.createCrmTask>[0];

suite("customer RPCs", (it) => {
  it("creates, lists and gets a customer", function* () {
    const code = newCode();
    expect(yield* rpc.createCustomer({ code, name: "Test Co" })).toMatchObject({
      name: "Test Co",
      accountType: "customer",
      currencyCode: "CAD",
      creditStatus: "clear",
    });

    expect(yield* rpc.getCustomer({ code })).toMatchObject({
      code,
      country: "CA",
      sales: { lastContactOn: null, lastOrderOn: null },
    });

    const newest = yield* rpc.listCustomers({});
    expect(newest.map((c) => c.code)).toContain(code);

    expect(yield* rpc.listCustomers({ search: code.toLowerCase() })).toMatchObject([{ code }]);
  });

  it("lets read-only staff list customers but not create them", function* () {
    yield* rpc.listCustomers({}).pipe(asRoles(["readonly"]));
    yield* rpc
      .createCustomer({ code: newCode(), name: "Nope" })
      .pipe(asRoles(["readonly"]), refusedAs("Forbidden", { permission: "sales.edit" }));
  });

  it("leaves an account's credit status, limit and terms to accounts", function* () {
    const code = newCode();
    const sales = asRoles(["sales"]);
    yield* rpc
      .createCustomer({ code: newCode(), name: "ZZ Nope", creditLimit: 5000 })
      .pipe(sales, refusedAs("Forbidden", { permission: "credit.edit" }));
    yield* rpc.createCustomer({ code, name: "ZZ Terms" }).pipe(sales);
    yield* rpc
      .updateCustomer({ code, creditLimit: 1000, paymentTerms: "30 days net" })
      .pipe(asRoles(["accounts"]));

    // A form sends back what it opened with: sales save the rest of the account...
    const renamed = yield* rpc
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
      yield* rpc
        .updateCustomer({ code, ...change })
        .pipe(sales, refusedAs("Forbidden", { permission: "credit.edit" }));
    }
    expect(yield* rpc.getCustomer({ code })).toMatchObject({
      creditLimit: 1000,
      creditStatus: "clear",
      paymentTerms: "30 days net",
    });
  });

  it("creates a full account and refuses unknown codes", function* () {
    const rep = yield* fixtures.referenceCode("rep", zz("R"));
    const tax = yield* fixtures.referenceCode("tax_code", zz("T"), { ratePct: 5 });
    const code = newCode();

    const account = {
      addressLines: ["1 Test Street", "Testville"],
      repCode: rep,
      taxCode: tax,
      deliveryRestrictions: ["tail_lift", "booking_24h"],
      creditLimit: 2500.5,
      city: "Testville",
      region: "BC",
    } as const;
    const created = yield* rpc.createCustomer({
      ...account,
      code,
      name: "Full Co",
      postcode: "V0V 0V0",
      creditStatus: "refer",
      notes: "Line one\nLine two",
    });
    expect(created).toMatchObject({ ...account, country: "CA" });

    expect(yield* rpc.listCustomers({ repCode: rep })).toMatchObject([{ code }]);

    yield* rpc
      .createCustomer({ code: newCode(), name: "Bad", repCode: "ZZNOSUCHREP" })
      .pipe(refusedAs("UnknownReference", { field: "repCode" }));

    // Codes are checked in one query; the first bad field, in form order, is reported.
    yield* rpc
      .createCustomer({
        code: newCode(),
        name: "Bad",
        repCode: rep,
        areaCode: "ZZNOSUCHAREA",
        taxCode: tax,
        zoneCode: "ZZNOSUCHZONE",
      })
      .pipe(refusedAs("UnknownReference", { field: "areaCode", value: "ZZNOSUCHAREA" }));
    // A valid code of the wrong kind is unknown too.
    yield* rpc
      .createCustomer({ code: newCode(), name: "Bad", repCode: rep, zoneCode: rep })
      .pipe(refusedAs("UnknownReference", { field: "zoneCode" }));
  });

  it("patches an account and keeps fields it does not name", function* () {
    const rep = yield* fixtures.referenceCode("rep", zz("R"));
    const code = newCode();
    yield* rpc.createCustomer({ code, name: "Before", repCode: rep, phone: "555-0100" });

    const patch = { name: "After", repCode: null, inactive: true };
    expect(yield* rpc.updateCustomer({ code, ...patch, noFurtherContact: true })).toMatchObject({
      ...patch,
      phone: "555-0100",
      sales: { noFurtherContact: true },
    });

    expect(yield* rpc.listCustomers({ search: code, inactive: true })).toMatchObject([{ code }]);
    expect(yield* rpc.listCustomers({ search: code, inactive: false })).toHaveLength(0);

    yield* rpc
      .updateCustomer({ code: newCode("NOPE"), name: "X" })
      .pipe(refusedAs("CustomerNotFound"));
  });

  it("filters the list by the analysis codes, and by having none", function* () {
    const tag = `ZZ Analysed ${zz("T")}`;
    const areaCode = yield* fixtures.referenceCode("area", zz("A"));
    const marketCode = yield* fixtures.referenceCode("market", zz("K"));
    const [filed, bare] = [newCode("F"), newCode("B")];
    yield* rpc.createCustomer({ code: filed, name: tag, areaCode, marketCode });
    yield* rpc.createCustomer({ code: bare, name: tag });
    const found = (filters: object) =>
      rpc
        .pageCustomers({ search: tag, limit: 50, ...filters })
        .pipe(Effect.map((page) => page.rows.map((c) => c.code)));
    expect(yield* found({ areaCodes: [areaCode] })).toEqual([filed]);
    expect(yield* found({ areaCodes: [""] })).toEqual([bare]);
    expect(yield* found({ areaCodes: [areaCode], marketCodes: [""] })).toEqual([]);
    expect([...(yield* found({ areaCodes: [areaCode, ""] }))].sort()).toEqual([filed, bare].sort());
    expect(yield* found({ sectorCodes: [areaCode] })).toEqual([]);
  });

  it("sets and clears an account's lapsed reason and no further contact", function* () {
    const code = newCode();
    yield* rpc.createCustomer({ code, name: "Lapsing" });

    const reason = yield* fixtures.referenceCode("lapsed_reason", zz("LR"));
    const lapse = { noFurtherContact: true, lapsedReasonCode: reason };
    expect((yield* rpc.updateCustomer({ code, ...lapse })).sales).toMatchObject(lapse);

    // A save that names neither leaves both as they were.
    expect((yield* rpc.updateCustomer({ code, name: "Lapsed" })).sales).toMatchObject(lapse);

    const back = { noFurtherContact: false, lapsedReasonCode: null };
    expect((yield* rpc.updateCustomer({ code, ...back })).sales).toMatchObject(back);

    yield* rpc
      .updateCustomer({ code, lapsedReasonCode: zz("NO") })
      .pipe(refusedAs("UnknownReference", { field: "lapsedReasonCode" }));
  });

  it("keeps a customer's delivery terms, defaulting to our own truck", function* () {
    const code = newCode();
    expect(yield* rpc.createCustomer({ code, name: "ZZ Deliveries" })).toMatchObject({
      deliveryMethod: "own_truck",
      deliveryWindow: "any",
      freightTerms: "prepaid",
      callAhead: false,
      callAheadNote: "",
    });
    const terms = {
      deliveryMethod: "carrier",
      deliveryWindow: "13:00-16:30",
      freightTerms: "third_party",
      callAhead: true,
      callAheadNote: "Ask for the ZZ dock",
    } as const;
    expect(yield* rpc.updateCustomer({ code, ...terms })).toMatchObject(terms);
  });

  it("sets tax code, currency and PO required, on the account and at conversion", function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const code = newCode();
    const terms = { taxCode, currencyCode: "USD", poRequired: true };
    const created = yield* rpc.createCustomer({ code, name: "Taxed Co", ...terms });
    expect(created).toMatchObject(terms);
    expect(yield* rpc.updateCustomer({ code, poRequired: false })).toMatchObject({
      taxCode,
      poRequired: false,
    });

    const conversion = { code: yield* prospect(), overrideMissingChecks: true };
    yield* rpc
      .convertProspect({ ...conversion, taxCode: "ZZNONE" })
      .pipe(refusedAs("UnknownReference"));
    expect((yield* rpc.getCustomer({ code: conversion.code })).accountType).toBe("prospect");
    const converted = yield* rpc.convertProspect({ ...conversion, taxCode, currencyCode: "USD" });
    expect(converted).toMatchObject({ accountType: "customer", taxCode, currencyCode: "USD" });
  });

  it("converts a prospect into a customer once", function* () {
    const code = yield* prospect();

    const prospects = yield* rpc.listCustomers({ search: code, accountType: "prospect" });
    expect(prospects.map((c) => c.code)).toEqual([code]);

    yield* received(code, "new_customer_form", "2026-12-10");
    yield* received(code, "credit_application", "2026-12-11");

    expect(yield* rpc.convertProspect({ code })).toMatchObject({
      accountType: "customer",
      onboarding: {
        convertedAt: expect.any(Date),
        convertedBy: testUser.name,
        convertedWithoutChecks: false,
      },
    });

    yield* rpc.convertProspect({ code }).pipe(refusedAs("InvalidState"));
    yield* rpc.convertProspect({ code: newCode("NOPE") }).pipe(refusedAs("CustomerNotFound"));
  });

  it("records the checks before conversion and warns while one is missing", function* () {
    const code = yield* prospect();

    const form = yield* received(code, "new_customer_form", "2026-12-12");
    expect(form.onboarding.newCustomerForm).toEqual({
      receivedOn: "2026-12-12",
      recordedBy: testUser.name,
    });
    expect(form.onboarding.creditApplication).toBeNull();

    yield* rpc
      .convertProspect({ code })
      .pipe(refusedAs("ProspectChecksMissing", { missing: ["credit_application"] }));
    expect((yield* rpc.getCustomer({ code })).accountType).toBe("prospect");

    const cleared = yield* received(code, "new_customer_form", null);
    expect(cleared.onboarding.newCustomerForm).toBeNull();
    const both = ["new_customer_form", "credit_application"];
    yield* rpc
      .convertProspect({ code })
      .pipe(refusedAs("ProspectChecksMissing", { missing: both }));

    const overridden = yield* rpc.convertProspect({ code, overrideMissingChecks: true });
    expect(overridden.accountType).toBe("customer");
    expect(overridden.onboarding.convertedWithoutChecks).toBe(true);

    yield* received(newCode("NOPE"), "credit_application", null).pipe(
      refusedAs("CustomerNotFound"),
    );
  });

  it("converts a prospect under a new code, carrying its flags and contacts", function* () {
    const target = newCode("C");
    const flags = { homeOrExport: "export", cashAccount: true, applyDeliveryCharge: true } as const;
    const code = yield* prospect(flags);
    yield* rpc.createContact({ customerCode: code, surname: "Buyer" });

    const taken = yield* fixtures.customer();
    yield* rpc
      .convertProspect({ code, newCode: taken, overrideMissingChecks: true })
      .pipe(refusedAs("CustomerCodeTaken"));
    expect((yield* rpc.getCustomer({ code })).accountType).toBe("prospect");

    const converted = yield* rpc.convertProspect({
      code,
      newCode: target,
      overrideMissingChecks: true,
    });
    expect(converted).toMatchObject({ code: target, accountType: "customer", ...flags });
    expect(yield* rpc.listContacts({ customerCode: target })).toMatchObject([{ surname: "Buyer" }]);
    yield* rpc.getCustomer({ code }).pipe(refusedAs("CustomerNotFound"));

    const [summary] = yield* rpc.listCustomers({ search: target });
    expect(summary?.cashAccount).toBe(true);
    const home = { homeOrExport: "home", cashAccount: false } as const;
    expect(yield* rpc.updateCustomer({ code: target, ...home })).toMatchObject({
      ...home,
      applyDeliveryCharge: true,
    });
  });

  it("maintains contacts and refuses to delete one an item names", function* () {
    const code = yield* fixtures.customer();

    const smith = yield* rpc.createContact({
      customerCode: code,
      surname: "Smith",
      forename: "Pat",
      salutation: "Dr",
      email: "pat@example.test",
    });
    const jones = yield* rpc.createContact({ customerCode: code, surname: "Jones" });
    expect(smith.excludeFromMailshots).toBe(false);
    expect([smith.salutation, jones.salutation]).toEqual(["Dr", ""]);
    expect([smith.position, smith.fax]).toEqual(["", ""]);
    const place = { salutation: "Ms", position: "Goods in", fax: "555-0177" };
    expect(yield* rpc.updateContact({ id: jones.id, ...place })).toMatchObject(place);

    const renamed = yield* rpc.updateContact({ id: smith.id, surname: "Smyth" });
    expect(renamed).toMatchObject({ surname: "Smyth", email: "pat@example.test" });

    const contacts = yield* rpc.listContacts({ customerCode: code });
    expect(contacts.map((c) => c.surname)).toEqual(["Jones", "Smyth"]);

    yield* rpc.deleteContact({ id: jones.id });
    yield* rpc.deleteContact({ id: jones.id }).pipe(refusedAs("NotFound"));

    const { specVersionId } = yield* fixtures.spec(code);
    yield* update("spec_versions", { id: specVersionId }, { contactId: smith.id });
    yield* rpc.deleteContact({ id: smith.id }).pipe(refusedAs("InvalidState"));

    yield* rpc
      .createContact({ customerCode: newCode("NOPE"), surname: "X" })
      .pipe(refusedAs("CustomerNotFound"));
  });

  it("numbers delivery addresses and keeps one default", function* () {
    const code = yield* fixtures.customer();
    const deliveryCode = yield* fixtures.referenceCode("delivery_code", zz("D"), {
      price: 25,
      priceUnit: "PAL",
    });

    const first = yield* address(code, "Warehouse", {
      shortName: "Dock",
      addressLines: ["2 Dock Road"],
      isDefault: true,
      deliveryCode,
      deliveryRestrictions: ["short_vehicle"],
    });
    const second = yield* address(code, "Plant", { isDefault: true });
    expect([first.number, second.number]).toEqual([1, 2]);
    expect(first.deliveryCode).toBe(deliveryCode);
    // OrderlineBOX's short name; an address without one has "".
    expect([first.shortName, second.shortName]).toEqual(["Dock", ""]);
    const renamed = yield* rpc.updateDeliveryAddress({ id: second.id, shortName: "Plant 2" });
    expect(renamed.shortName).toBe("Plant 2");

    // A blind BOL prints only the address's name, so one that always goes blind needs one.
    const blind = yield* rpc.updateDeliveryAddress({ id: second.id, alwaysBlind: true });
    expect(blind.alwaysBlind).toBe(true);
    yield* rpc
      .updateDeliveryAddress({ id: second.id, name: "" })
      .pipe(refusedAs("ValidationFailed"));

    const listed = yield* rpc.listDeliveryAddresses({ customerCode: code });
    expect(listed).toMatchObject([
      { number: 1, isDefault: false },
      { number: 2, isDefault: true },
    ]);

    yield* rpc.updateDeliveryAddress({ id: first.id, active: false });
    expect(yield* rpc.listDeliveryAddresses({ customerCode: code })).toMatchObject([{ number: 2 }]);
    const all = yield* rpc.listDeliveryAddresses({ customerCode: code, includeInactive: true });
    expect(all.map((a) => a.number)).toEqual([1, 2]);

    yield* rpc
      .updateDeliveryAddress({ id: second.id, zoneCode: "ZZNOZONE" })
      .pipe(refusedAs("UnknownReference", { field: "zoneCode" }));
    yield* rpc.updateDeliveryAddress({ id: 2_000_000_000, name: "X" }).pipe(refusedAs("NotFound"));
  });

  it("puts a delivery address in the country of its province or state", function* () {
    const code = yield* fixtures.customer();

    // A US state with no country given is in the US, not the CA an address starts as.
    const yard = yield* address(code, "ZZ Yard", { region: "WA" });
    expect(yard.country).toBe("US");
    const plant = yield* address(code, "ZZ Plant", { region: "ON" });
    expect(plant.country).toBe("CA");
    // With no province or state it is Canadian, as before.
    expect((yield* address(code, "ZZ Bare")).country).toBe("CA");

    // A state given with the other country is refused, and nothing is added.
    yield* address(code, "ZZ Wrong", { region: "WA", country: "CA" }).pipe(
      refusedAs("ValidationFailed", { message: "WA is a US state: the country is US" }),
    );
    // So is a name cut to two letters, on an address and on an account.
    yield* address(code, "ZZ Cut", { region: "BR" }).pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .createCustomer({ code: newCode(), name: "ZZ Cut Co", region: "BR", country: "CA" })
      .pipe(refusedAs("ValidationFailed"));
    const listed = yield* rpc.listDeliveryAddresses({ customerCode: code });
    expect(listed.map((a) => a.name)).toEqual(["ZZ Yard", "ZZ Plant", "ZZ Bare"]);

    // An address moved to another province or state takes its country.
    expect(yield* rpc.updateDeliveryAddress({ id: plant.id, region: "NY" })).toMatchObject({
      region: "NY",
      country: "US",
    });
    // A country sent on its own is checked against the state on file.
    yield* rpc
      .updateDeliveryAddress({ id: plant.id, country: "CA" })
      .pipe(refusedAs("ValidationFailed", { message: "NY is a US state: the country is US" }));
    const home = { region: "BC", country: "CA" };
    expect(yield* rpc.updateDeliveryAddress({ id: plant.id, ...home })).toMatchObject(home);
    // Any other change leaves the country alone.
    expect(yield* rpc.updateDeliveryAddress({ id: yard.id, name: "ZZ Yard 2" })).toMatchObject({
      name: "ZZ Yard 2",
      country: "US",
    });

    // The ship-to entered with a new account follows the same rule.
    const account = newCode();
    yield* rpc.createCustomer({
      code: account,
      name: "ZZ Stateside Co",
      shipTo: { name: "ZZ Dock", region: "OR" },
    });
    expect(yield* rpc.listDeliveryAddresses({ customerCode: account })).toMatchObject([
      { region: "OR", country: "US" },
    ]);
  });

  it("opens an account with a separate ship-to as its default delivery address", function* () {
    const code = newCode();
    const created = yield* rpc.createCustomer({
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
    expect(yield* rpc.listDeliveryAddresses({ customerCode: code })).toMatchObject([
      { number: 1, name: "Bill Co warehouse", postcode: "T2T 2T2", region: "AB", isDefault: true },
    ]);

    // Without one, goods go to the billing address: no delivery address is made.
    const plain = newCode();
    yield* rpc.createCustomer({ code: plain, name: "Plain Co", postcode: "V2V 2V2" });
    expect(yield* rpc.listDeliveryAddresses({ customerCode: plain })).toEqual([]);

    // A taken code opens nothing, the ship-to included.
    yield* rpc
      .createCustomer({ code, name: "Again", shipTo: { name: "Elsewhere" } })
      .pipe(refusedAs("CustomerCodeTaken"));
    expect(yield* rpc.listDeliveryAddresses({ customerCode: code })).toHaveLength(1);
  });

  it("saves a new account's buyer as its first contact, or neither of them", function* () {
    const code = newCode();
    const created = yield* rpc.createCustomer({
      code,
      name: "Buying Co",
      phone: "555-0100",
      email: "office@zz.example",
      buyer: { name: " Zoe Anne  Zedson ", email: "zoe@zz.example", phone: "555-0123" },
    });
    // The account's own phone and email stay the company's.
    expect([created.phone, created.email]).toEqual(["555-0100", "office@zz.example"]);
    const named = { forename: "Zoe Anne", surname: "Zedson", jobTitle: "Buyer" };
    expect(yield* rpc.listContacts({ customerCode: code })).toMatchObject([
      { ...named, email: "zoe@zz.example", phone: "555-0123" },
    ]);

    // One word is a surname; without a buyer there is no contact.
    const single = newCode();
    yield* rpc.createCustomer({ code: single, name: "Short Co", buyer: { name: "Zed" } });
    expect(yield* rpc.listContacts({ customerCode: single })).toMatchObject([
      { forename: "", surname: "Zed", jobTitle: "Buyer", email: "", phone: "" },
    ]);
    const none = newCode();
    yield* rpc.createCustomer({ code: none, name: "Quiet Co" });
    expect(yield* rpc.listContacts({ customerCode: none })).toEqual([]);

    // A buyer the database refuses (Postgres text can't hold a NUL) leaves no account either.
    const failed = newCode();
    const exit = yield* rpc
      .createCustomer({
        code: failed,
        name: "Failed Co",
        shipTo: { name: "Failed Co warehouse" },
        buyer: { name: "Zed", email: "zed\u0000@zz.example" },
      })
      .pipe(Effect.exit);
    expect(exit._tag).toBe("Failure");
    yield* rpc.getCustomer({ code: failed }).pipe(refusedAs("CustomerNotFound"));
  });

  it("gives each delivery address its own contact", function* () {
    const code = newCode();
    yield* rpc.createCustomer({
      code,
      name: "Two Docks Co",
      shipTo: { name: "North dock", contactName: "Zed North", contactEmail: "north@zz.example" },
    });
    const contact = { contactName: "Zed South", contactEmail: "south@zz.example" };
    const south = yield* address(code, "South dock", { phone: "555-0102", ...contact });
    expect(south).toMatchObject(contact);
    expect(yield* address(code, "Yard")).toMatchObject({ contactName: "", contactEmail: "" });

    // Changing one leaves the others, and the fields not given, alone.
    yield* rpc.updateDeliveryAddress({ id: south.id, contactName: "Zed West" });
    const listed = yield* rpc.listDeliveryAddresses({ customerCode: code });
    expect(listed.map((a) => [a.name, a.contactName, a.contactEmail, a.phone])).toEqual([
      ["North dock", "Zed North", "north@zz.example", ""],
      ["South dock", "Zed West", "south@zz.example", "555-0102"],
      ["Yard", "", "", ""],
    ]);
  });

  it("raises, completes and follows up CRM tasks", function* () {
    const code = yield* fixtures.customer();
    const other = yield* fixtures.customer();
    const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
    const user = `${zz("U").toLowerCase()}@rlpackaging.ca`;
    const { specNo } = yield* fixtures.spec(code);
    const { specNo: otherSpecNo } = yield* fixtures.spec(other);

    const task = (dueOn: string, more: Partial<CrmTask> = {}) =>
      rpc.createCrmTask({
        customerCode: code,
        taskTypeCode: taskType,
        dueOn: day(dueOn),
        ...more,
      });
    const accountTask = yield* task("2027-02-01", {
      assignedTo: user,
      notes: "Call about the spring range",
    });
    expect(accountTask).toMatchObject({ specNo: null, customerName: "Test Customer" });

    const specTask = yield* task("2027-01-10", { specNo, assignedTo: user, ratingPct: 50 });
    expect(specTask.specNo).toBe(specNo);

    yield* task("2027-01-10", { specNo: otherSpecNo }).pipe(refusedAs("ValidationFailed"));
    yield* task("2027-01-10", { taskTypeCode: "ZZNOTYPE" }).pipe(refusedAs("UnknownReference"));

    // "My CRM": open tasks of one user, earliest due first.
    const mine = yield* rpc.listCrmTasks({ assignedTo: user });
    expect(mine.map((t) => t.id)).toEqual([specTask.id, accountTask.id]);

    const moved = yield* rpc.updateCrmTask({ id: accountTask.id, dueOn: day("2027-01-05") });
    expect(moved).toMatchObject({ dueOn: "2027-01-05", notes: "Call about the spring range" });

    const done = yield* rpc.completeCrmTask({
      id: specTask.id,
      completionNote: "Spoke to buyer",
      followUp: { taskTypeCode: taskType, dueOn: day("2027-03-01"), notes: "Chase decision" },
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

    const open = yield* rpc.listCrmTasks({ assignedTo: user });
    expect(open.map((t) => t.id)).toEqual([accountTask.id, done.followUp!.id]);
    const completed = yield* rpc.listCrmTasks({ assignedTo: user, status: "completed" });
    expect(completed.map((t) => t.id)).toEqual([specTask.id]);
    expect(yield* rpc.listCrmTasks({ specNo, status: "all" })).toHaveLength(2);

    yield* rpc
      .updateCrmTask({ id: specTask.id, notes: "Too late" })
      .pipe(refusedAs("InvalidState"));
    yield* rpc.completeCrmTask({ id: specTask.id }).pipe(refusedAs("InvalidState"));

    // A bad follow-up type rolls the completion back.
    yield* rpc
      .completeCrmTask({
        id: accountTask.id,
        followUp: { taskTypeCode: "ZZNOTYPE", dueOn: day("2027-04-01") },
      })
      .pipe(refusedAs("UnknownReference"));
    const stillOpen = yield* rpc.listCrmTasks({ assignedTo: user });
    expect(stillOpen.map((t) => t.id)).toContain(accountTask.id);

    // Unassigned on create means the signed-in member of staff; only staff emails fit.
    const own = yield* task("2027-05-01");
    expect(own.assignedTo).toBe(testUser.email);

    // A task raised by mistake is deleted; a completed one is history and stays.
    yield* rpc.deleteCrmTask({ id: own.id });
    const afterDelete = yield* rpc.listCrmTasks({ customerCode: code, status: "all" });
    expect(afterDelete.map((t) => t.id)).not.toContain(own.id);
    yield* rpc.deleteCrmTask({ id: own.id }).pipe(refusedAs("NotFound"));
    yield* rpc.deleteCrmTask({ id: specTask.id }).pipe(refusedAs("InvalidState"));
  });

  it("completing an item's task can set the item live or dead", function* () {
    const code = yield* fixtures.customer();
    const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
    const lost = yield* fixtures.referenceCode("lost_reason", zz("L"));
    const winning = yield* fixtures.spec(code, { status: "approved" });
    const losing = yield* fixtures.spec(code, { status: "unapproved" });
    const task = (specNo?: string) =>
      rpc.createCrmTask({
        customerCode: code,
        taskTypeCode: taskType,
        dueOn: day("2027-01-10"),
        ...(specNo === undefined ? {} : { specNo }),
      });
    const statusOf = (specId: number) =>
      sql`SELECT status, lost_reason_code AS lost FROM spec_versions WHERE spec_id = ${specId}`;

    // Live (action E): an approved item goes live with the task.
    const won = yield* task(winning.specNo);
    const live = yield* rpc.completeCrmTask({ id: won.id, specStatus: "live" });
    expect(live.specStatus).toBe("live");
    expect(live.completed.completedAt).toBeInstanceOf(Date);
    expect(yield* statusOf(winning.specId)).toMatchObject([{ status: "live" }]);

    // Dead (action B), with its lost reason.
    const gone = yield* task(losing.specNo);
    const dead = yield* rpc.completeCrmTask({
      id: gone.id,
      specStatus: "dead",
      lostReasonCode: lost,
    });
    expect(dead.specStatus).toBe("dead");
    expect(yield* statusOf(losing.specId)).toEqual([{ status: "dead", lost }]);

    // A refused status change leaves the task open: a dead item cannot go live.
    const again = yield* task(losing.specNo);
    yield* rpc
      .completeCrmTask({ id: again.id, specStatus: "live" })
      .pipe(refusedAs("InvalidState"));
    const [stillOpen] = yield* rpc.listCrmTasks({ specNo: losing.specNo });
    expect(stillOpen?.id).toBe(again.id);

    // An account task has no item to change; nor does a lost reason fit without dead.
    const account = yield* task();
    yield* rpc
      .completeCrmTask({ id: account.id, specStatus: "dead" })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .completeCrmTask({ id: account.id, lostReasonCode: lost })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("lists when each account was last contacted and is next due, and sorts by them", function* () {
    const tag = zz("SEEN");
    const make = (name: string) =>
      Effect.map(rpc.createCustomer({ code: newCode(), name: `${tag} ${name}` }), (c) => c.code);
    const never = yield* make("never");
    const lately = yield* make("lately");
    const longAgo = yield* make("long ago");
    const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
    const contacted = (customerCode: CustomerCode, on: string) =>
      rpc.logCustomerActivity({ customerCode, occurredOn: day(on), notes: "ZZ call" });
    yield* contacted(lately, "2026-06-01");
    yield* contacted(lately, "2026-11-02");
    yield* contacted(longAgo, "2026-01-05");
    const due = (customerCode: CustomerCode, on: string) =>
      rpc.createCrmTask({ customerCode, taskTypeCode: taskType, dueOn: day(on) });
    yield* due(longAgo, "2027-03-01");
    const done = yield* due(longAgo, "2027-01-01");
    yield* rpc.completeCrmTask({ id: done.id });
    yield* due(lately, "2027-02-01");

    const sorted = (by: "lastContact" | "nextFollowUp", desc = false) =>
      Effect.gen(function* () {
        const input = { search: tag, sort: { by, desc }, limit: 2 } as const;
        const first = yield* rpc.pageCustomers(input);
        const rest = yield* rpc.pageCustomers({ ...input, after: first.next! });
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
  });

  it("logs contacts and derives the last contact, quote and order dates", function* () {
    const code = yield* fixtures.customer();
    const outcome = yield* fixtures.referenceCode("outcome", zz("O"));
    const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
    const smith = yield* rpc.createContact({ customerCode: code, surname: "Smith" });
    const other = yield* fixtures.customer();
    const stranger = yield* rpc.createContact({ customerCode: other, surname: "Stranger" });

    const contact = {
      customerCode: code,
      occurredOn: day("2026-11-02"),
      contactId: smith.id,
      outcomeCode: outcome,
      notes: "Sample sent",
    };
    const first = yield* rpc.logCustomerActivity(contact);
    expect(first.activity).toMatchObject({ ...contact, loggedBy: testUser.name });
    expect(first.followUp).toBeNull();

    const second = yield* rpc.logCustomerActivity({
      customerCode: code,
      occurredOn: day("2026-12-01"),
      notes: "Rang about pricing",
      followUp: { taskTypeCode: taskType, dueOn: day("2027-01-12") },
    });
    expect(second.followUp).toMatchObject({
      customerCode: code,
      assignedTo: testUser.email,
      dueOn: "2027-01-12",
    });

    // The log keeps every contact, newest first; the account shows the latest.
    const log = yield* rpc.listCustomerActivities({ customerCode: code });
    expect(log.map((a) => a.id)).toEqual([second.activity.id, first.activity.id]);
    const account = yield* rpc.getCustomer({ code });
    expect(account.sales).toMatchObject({ lastContactOn: "2026-12-01", potentialValue: 0 });

    // The account's potential value adds up its current specs'.
    const a = yield* fixtures.spec(code);
    const b = yield* fixtures.spec(code);
    yield* update("specs", { id: a.specId }, { potentialValue: 1200.5 });
    yield* update("specs", { id: b.specId }, { potentialValue: 800 });
    expect((yield* rpc.getCustomer({ code })).sales.potentialValue).toBe(2000.5);
    yield* update("specs", { id: b.specId }, { archived: true });
    expect((yield* rpc.getCustomer({ code })).sales.potentialValue).toBe(1200.5);

    const next = { customerCode: code, occurredOn: day("2026-12-02") };
    yield* rpc
      .logCustomerActivity({ ...next, contactId: stranger.id })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .logCustomerActivity({ ...next, outcomeCode: "ZZNOOUT" })
      .pipe(refusedAs("UnknownReference", { field: "outcomeCode" }));
    yield* rpc
      .logCustomerActivity({ ...next, customerCode: newCode("NOPE") })
      .pipe(refusedAs("CustomerNotFound"));

    // A quote (spec version) and an order set the other dates.
    const { specVersionId } = yield* fixtures.spec(code);
    yield* salesOrder(code, [], { orderDate: "2026-12-05" });
    const [quoted] = yield* sql<{ day: string }>`
      SELECT created_at::date::text AS day FROM spec_versions WHERE id = ${specVersionId}
    `;
    expect((yield* rpc.getCustomer({ code })).sales).toMatchObject({
      lastOrderOn: "2026-12-05",
      lastQuoteOn: quoted!.day,
    });
  });

  it("renames an account and carries its records with it", function* () {
    const code = yield* fixtures.customer();
    const taken = yield* fixtures.customer();
    yield* rpc.createContact({ customerCode: code, surname: "Smith" });
    const { specId } = yield* fixtures.spec(code);

    const newCodeValue = newCode("R");
    const renamed = yield* rpc.renameCustomer({ code, newCode: newCodeValue });
    expect(renamed.code).toBe(newCodeValue);
    const contacts = yield* rpc.listContacts({ customerCode: newCodeValue });
    expect(contacts.map((c) => c.surname)).toEqual(["Smith"]);
    expect(yield* sql`SELECT customer_code FROM specs WHERE id = ${specId}`).toEqual([
      { customer_code: newCodeValue },
    ]);
    yield* rpc.getCustomer({ code }).pipe(refusedAs("CustomerNotFound"));

    yield* rpc
      .renameCustomer({ code: newCodeValue, newCode: taken })
      .pipe(refusedAs("CustomerCodeTaken"));
    yield* rpc
      .renameCustomer({ code: newCode("NOPE"), newCode: newCode("R") })
      .pipe(refusedAs("CustomerNotFound"));
  });

  it("renames an account a deleted item and a past recost name", function* () {
    const code = yield* fixtures.customer();
    // The deleted items list keeps the code as plain text: a trigger moves it.
    const deleted = { itemNo: zz("D"), versions: 1, snapshot: "{}", reason: "ZZ rename" };
    yield* insert("spec_deletions", { customerCode: code, ...deleted });
    // A past recost names the account in its scope and in its heading.
    const [recost] = yield* sql<{ id: number }>`
        INSERT INTO spec_recosts (scope, scope_label, reason)
        VALUES (jsonb_build_object('customerCode', ${code}::text),
                ${`Items that belong to ${code} ZZ Renamed`}, 'ZZ rename')
        RETURNING id
      `;

    const renamed = yield* rpc.renameCustomer({ code, newCode: newCode("R") });
    const deletions = (of: string) => sql`SELECT 1 FROM spec_deletions WHERE customer_code = ${of}`;
    expect(yield* deletions(renamed.code)).toHaveLength(1);
    expect(yield* deletions(code)).toHaveLength(0);
    const heading = yield* sql`
      SELECT scope ->> 'customerCode' AS "customerCode", scope_label AS label
      FROM spec_recosts WHERE id = ${recost!.id}
    `;
    expect(heading).toEqual([
      { customerCode: renamed.code, label: `Items that belong to ${renamed.code} ZZ Renamed` },
    ]);
  });

  it("has every foreign key to an account code follow a rename", function* () {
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
  });

  it("stamps who created an account", function* () {
    const code = newCode();
    yield* rpc.createCustomer({ code, name: "Stamped" });
    expect(yield* sql`SELECT created_by FROM customers WHERE code = ${code}`).toEqual([
      { created_by: testUser.id },
    ]);
  });
});

describe("schema", () => {
  it("assigns CRM tasks to staff emails only", () => {
    expect(Schema.is(StaffEmail)("zz-rep@rlpackaging.ca")).toBe(true);
    expect(Schema.is(StaffEmail)("someone@example.com")).toBe(false);
    expect(Schema.is(StaffEmail)("JB")).toBe(false);
  });
});
