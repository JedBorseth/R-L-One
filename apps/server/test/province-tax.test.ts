import { expect } from "@effect/vitest";
import { type CustomerCode, type IsoDate, invoiceTaxWarning, taxPlaces } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CustomerHandlers } from "../src/customers/handlers.ts";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { ReferenceHandlers } from "../src/reference/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

/**
 * Tax by province (docs/departures.md, "Tax codes come from a table by province"): which code
 * goods delivered to another province are charged, and what overrides it.
 */

/** A customer billed in `region`, taxed at `ratePct`. */
const customer = (region: string, ratePct: number, country = "CA") =>
  Effect.gen(function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct });
    const customerCode = yield* fixtures.customer(zz("C"), { name: "ZZ Provinces", taxCode });
    yield* sql`UPDATE customers SET region = ${region}, country = ${country}
               WHERE code = ${customerCode}`;
    return { customerCode: customerCode as CustomerCode, taxCode };
  }).pipe(Effect.orDie);

const address = (
  customerCode: string,
  number: number,
  region: string,
  options: { readonly country?: string; readonly taxCode?: string } = {},
) =>
  Effect.gen(function* () {
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO delivery_addresses (customer_code, number, name, region, country, tax_code)
      VALUES (${customerCode}, ${number}, ${`ZZ site ${number}`}, ${region},
              ${options.country ?? "CA"}, ${options.taxCode ?? null})
      RETURNING id
    `;
    return row!.id;
  }).pipe(Effect.orDie);

const invoiceTo = (customerCode: CustomerCode, deliveryAddressId: number) =>
  rpc.createManualInvoice({
    customerCode,
    deliveryAddressId,
    lines: [{ description: "ZZ boxes", quantity: 1, price: 100 }],
  });

layer(
  testLayer(
    Layer.mergeAll(
      CustomerHandlers,
      DespatchHandlers,
      InvoiceHandlers,
      ReferenceHandlers,
      SalesOrderHandlers,
    ),
  ),
)("tax by province", (it) => {
  it("starts with accounting's codes, and none where they have none", function* () {
    const rows = yield* rpc.listProvinceTaxCodes();
    expect(rows.map((r) => r.place)).toEqual([...taxPlaces]);
    expect(Object.fromEntries(rows.map((r) => [r.place, r.taxCode]))).toEqual({
      BC: "GP",
      AB: "G",
      SK: "GPS",
      MB: "G",
      ON: "H",
      QC: "GQ",
      NB: null,
      NS: null,
      PE: null,
      NL: null,
      YT: "G",
      NT: "G",
      NU: "G",
      US: "GE",
      OTHER: "GE",
    });
  });

  it("decides a delivery's code by its place", function* () {
    const { customerCode, taxCode } = yield* customer("AB", 5);
    const at = (code: CustomerCode, region: string, country = "CA") =>
      rpc
        .taxForShipTo({ customerCode: code, region, country })
        .pipe(Effect.map((t) => [t.taxCode, t.basis]));
    expect(yield* at(customerCode, "BC")).toEqual(["GP", "province"]);
    expect(yield* at(customerCode, "on")).toEqual(["H", "province"]);
    // Its own province is the customer's business, and so is one nobody typed.
    expect(yield* at(customerCode, "AB")).toEqual([taxCode, "customer"]);
    expect(yield* at(customerCode, "")).toEqual([taxCode, "customer"]);
    expect(yield* at(customerCode, "NS")).toEqual([taxCode, "none"]);
    // A state is in the US though the address was saved as Canadian; "NL" abroad is not
    // Newfoundland; and a country needs no state.
    expect(yield* at(customerCode, "WA", "CA")).toEqual(["GE", "province"]);
    expect(yield* at(customerCode, "", "US")).toEqual(["GE", "province"]);
    expect(yield* at(customerCode, "", "NL")).toEqual(["GE", "province"]);

    // An exempt customer is exempt across Canada; a US one is not when it takes delivery here.
    const exempt = yield* customer("AB", 0);
    expect(yield* at(exempt.customerCode, "ON")).toEqual([exempt.taxCode, "exempt"]);
    const abroad = yield* customer("WA", 0, "US");
    expect(yield* at(abroad.customerCode, "OR", "US")).toEqual([abroad.taxCode, "exempt"]);
    expect(yield* at(abroad.customerCode, "BC")).toEqual(["GP", "province"]);
  });

  it("taxes shipments and invoices by where the goods go, until someone says otherwise", function* () {
    const { customerCode, taxCode } = yield* customer("AB", 5);
    const ontario = yield* address(customerCode, 1, "ON");
    const own = yield* address(customerCode, 2, "ON", { taxCode });

    const raised = yield* invoiceTo(customerCode, ontario);
    expect(raised).toMatchObject({ taxTotal: 13, taxCheck: { addressTaxCode: "H" } });
    expect(invoiceTaxWarning(raised.taxCheck)).toBeNull();
    expect((yield* invoiceTo(customerCode, own)).taxTotal).toBe(5);

    // Staff can still charge another code on the invoice, and are told it is not the province's.
    const changed = yield* rpc.updatePendingInvoice({
      invoiceNo: raised.invoiceNo,
      lines: [{ invoiceLineId: raised.lines[0]!.id, taxCode }],
    });
    expect(changed.taxTotal).toBe(5);
    expect(invoiceTaxWarning(changed.taxCheck)).toBe("raised_at_customers_code");

    // A charge added to it later is taxed by where the goods go too.
    const added = yield* rpc.updatePendingInvoice({
      invoiceNo: raised.invoiceNo,
      addLines: [{ description: "ZZ forgotten charge", quantity: 1, price: 100 }],
    });
    expect(added.lines.map((l) => l.taxCode)).toEqual([taxCode, "H"]);
    expect(added.taxTotal).toBe(18);

    const spec = yield* fixtures.spec(customerCode);
    const { line } = yield* rpc.createOrderFromSpec({
      specNo: spec.specNo,
      quantity: 500,
      dueOn: "2034-07-15" as IsoDate,
      price: 1,
      priceReason: "ZZ agreed",
      orderType: "sales_only",
    });
    // A deposit is taxed by where its order goes: 13% in Ontario.
    yield* sql`UPDATE sales_orders SET delivery_address_id = ${ontario}
                   WHERE order_no = ${line.orderNo}`;
    const deposit = yield* rpc.createDeposit({
      salesOrderNo: line.orderNo,
      of: { amount: 100 },
    });
    expect(deposit).toMatchObject({ goodsTotal: 100, taxTotal: 13 });
    yield* rpc.voidInvoice({ invoiceNo: deposit.invoiceNo, reason: "ZZ" });
    yield* sql`UPDATE sales_orders SET delivery_address_id = NULL
                   WHERE order_no = ${line.orderNo}`;
    yield* (yield* StockLedger)
      .receive({
        type: "production_receipt",
        partId: line.partId,
        quantity: 500,
        unitCost: 0.4,
        reference: "ZZ stock",
      })
      .pipe(Effect.orDie);
    const { despatchNo } = yield* rpc.createDespatch({
      customerCode,
      deliveryAddressId: ontario,
      lines: [{ salesOrderLineId: line.id, quantity: 500 }],
    });
    const billed = yield* sql`
        SELECT il.tax_code AS "taxCode", il.tax_value::float8 AS tax
        FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
        WHERE i.despatch_no = ${despatchNo} AND NOT il.is_charge
      `;
    expect(billed).toEqual([{ taxCode: "H", tax: 65 }]);
  });

  it("says when the province's code adds a PST that the customer's leaves off", function* () {
    const { customerCode } = yield* customer("WA", 5, "US");
    yield* sql`UPDATE customers SET tax_code = 'GE', payment_terms = 'Net 30'
                 WHERE code = ${customerCode}`;
    const bc = yield* address(customerCode, 1, "BC");
    const chosen = yield* address(customerCode, 2, "BC", { taxCode: "GP" });

    const raised = yield* invoiceTo(customerCode, bc);
    expect(raised).toMatchObject({ taxTotal: 12, termsMissing: false });
    expect(invoiceTaxWarning(raised.taxCheck)).toBe("pst_added");
    // An address's own code was chosen for it.
    expect(invoiceTaxWarning((yield* invoiceTo(customerCode, chosen)).taxCheck)).toBeNull();

    yield* sql`UPDATE customers SET payment_terms = ' ' WHERE code = ${customerCode}`;
    const again = yield* rpc.getInvoice({ invoiceNo: raised.invoiceNo });
    expect(again).toMatchObject({ termsMissing: true, dueOn: null });
  });

  it("keeps an address's tax when its customer is merged into another", function* () {
    const from = yield* customer("AB", 5);
    const into = yield* customer("BC", 12);
    yield* address(from.customerCode, 1, "AB");
    yield* address(from.customerCode, 2, "ON");
    yield* rpc.mergeCustomers({ code: from.customerCode, intoCode: into.customerCode });
    const moved = yield* rpc.listDeliveryAddresses({ customerCode: into.customerCode });
    // Alberta was at the customer's own code, which it keeps; Ontario goes by province still.
    expect(moved.map((a) => [a.region, a.taxCode])).toEqual(
      expect.arrayContaining([
        ["AB", from.taxCode],
        ["ON", null],
      ]),
    );
  });

  it("says when a customer's code does not fit where it is billed, and changes nothing", function* () {
    const unrated = yield* fixtures.referenceCode("tax_code", zz("TX"), {});
    /** The problem a customer billed there on `taxCode` has, on its page and in the list. */
    const billed = (region: string, country: string, taxCode: string | null) =>
      Effect.gen(function* () {
        const { customerCode } = yield* customer(region, 5, country);
        yield* sql`UPDATE customers SET tax_code = ${taxCode} WHERE code = ${customerCode}`;
        const tax = yield* rpc.taxForShipTo({ customerCode, region, country });
        expect(tax.taxCode).toBe(taxCode);
        const { rows } = yield* rpc.pageCustomers({ search: customerCode, limit: 5 });
        expect(rows.map((r) => r.taxProblem)).toEqual([tax.problem]);
        return { customerCode, problem: tax.problem, placeTaxCode: tax.placeTaxCode };
      });

    const ontario = yield* billed("ON", "CA", "G");
    expect(ontario).toMatchObject({ problem: "wrong_tax", placeTaxCode: "H" });
    // QST is not a tax a customer is exempt from by reselling; PST is.
    expect(yield* billed("QC", "CA", "G")).toMatchObject({ problem: "wrong_tax" });
    expect(yield* billed("BC", "CA", "G")).toMatchObject({ problem: "no_pst" });
    const washington = yield* billed("WA", "US", "G");
    expect(washington).toMatchObject({ problem: "wrong_tax", placeTaxCode: "GE" });
    expect(yield* billed("MB", "CA", unrated)).toMatchObject({ problem: "no_rate" });
    expect(yield* billed("MB", "CA", null)).toMatchObject({ problem: "no_code" });
    expect(yield* billed("NS", "CA", "G")).toMatchObject({ problem: "no_place_code" });
    for (const [region, country, code] of [
      ["BC", "CA", "GP"],
      ["AB", "CA", "G"],
      // An exempt customer, another 0% code than Setup's, and a place nobody typed.
      ["ON", "CA", "GE"],
      ["WA", "US", "Z"],
      ["", "CA", "G"],
    ] as const) {
      expect((yield* billed(region, country, code)).problem).toBeNull();
    }

    const found = yield* rpc.pageCustomers({
      search: ontario.customerCode,
      taxProblems: ["wrong_tax"],
      limit: 5,
    });
    expect(found.rows).toHaveLength(1);
    expect(
      (yield* rpc.pageCustomers({
        search: ontario.customerCode,
        taxProblems: ["no_rate"],
        limit: 5,
      })).rows,
    ).toEqual([]);

    // Its invoice to the account's own address is raised at its code all the same, and says so.
    const line = { description: "ZZ boxes", quantity: 1, price: 100 };
    const raised = yield* rpc.createManualInvoice({
      customerCode: ontario.customerCode,
      lines: [line],
    });
    expect(raised).toMatchObject({
      taxTotal: 5,
      taxCheck: null,
      taxProblem: {
        problem: "wrong_tax",
        taxCode: "G",
        placeTaxCode: "H",
        addressNumber: null,
      },
    });
    // A code staff chose for the line is theirs, and so is an address's own.
    expect(
      yield* rpc.createManualInvoice({
        customerCode: washington.customerCode,
        lines: [{ ...line, taxCode: "GP" }],
      }),
    ).toMatchObject({ taxProblem: null });
    const own = yield* address(ontario.customerCode, 1, "ON", { taxCode: "G" });
    expect((yield* invoiceTo(ontario.customerCode, own)).taxProblem).toBeNull();
    const issued = yield* rpc.issueInvoices({ invoiceNos: [raised.invoiceNo] });
    expect(issued.map((i) => [i.status, i.taxTotal, i.taxProblem])).toEqual([["issued", 5, null]]);
  });

  it("says an address's own code is retired, whether or not it fits the province", function* () {
    const { customerCode } = yield* customer("BC", 12);
    for (const [number, ratePct] of [
      [1, 12],
      // Another tax than the province's, which was chosen for the address and is no warning.
      [2, 5],
    ] as const) {
      const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct });
      const site = yield* address(customerCode, number, "BC", { taxCode });
      const there = { customerCode, region: "BC", country: "CA", taxCode };
      const raised = yield* invoiceTo(customerCode, site);
      expect(raised.taxProblem).toBeNull();
      expect(yield* rpc.taxForShipTo(there)).toMatchObject({ taxCode, problem: null });

      yield* rpc.setReferenceCodeActive({ kind: "tax_code", code: taxCode, active: false });
      expect(yield* rpc.taxForShipTo(there)).toMatchObject({ taxCode, problem: "retired" });
      // Taxed as it was: only said.
      expect(yield* rpc.getInvoice({ invoiceNo: raised.invoiceNo })).toMatchObject({
        taxTotal: ratePct,
        taxProblem: { problem: "retired", taxCode, addressNumber: number },
      });
    }
  });

  it.rolledBack(
    "follows the table when it changes, but not on invoices already raised",
    function* () {
      const { customerCode, taxCode } = yield* customer("AB", 5);
      const site = yield* address(customerCode, 1, "NS");
      const hst = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 15 });
      const before = yield* invoiceTo(customerCode, site);
      expect(before.taxTotal).toBe(5);
      expect(invoiceTaxWarning(before.taxCheck)).toBe("no_address_code");

      const saved = yield* rpc.saveProvinceTaxCodes({
        codes: [{ place: "NS", taxCode: hst }],
      });
      expect(saved.find((r) => r.place === "NS")?.taxCode).toBe(hst);
      expect(saved.find((r) => r.place === "ON")?.taxCode).toBe("H");
      expect((yield* invoiceTo(customerCode, site)).taxTotal).toBe(15);
      const after = yield* rpc.getInvoice({ invoiceNo: before.invoiceNo });
      expect(after.taxTotal).toBe(5);
      expect(invoiceTaxWarning(after.taxCheck)).toBe("raised_at_customers_code");

      // A code retired since counts as none set, and one not on file is refused.
      yield* rpc.setReferenceCodeActive({ kind: "tax_code", code: hst, active: false });
      expect(yield* rpc.taxForShipTo({ customerCode, region: "NS", country: "CA" })).toEqual({
        taxCode,
        basis: "none",
        problem: "no_place_code",
        placeTaxCode: null,
      });
      // The customer's own code, retired, still taxes them, and says so.
      yield* rpc.setReferenceCodeActive({ kind: "tax_code", code: taxCode, active: false });
      const home = { customerCode, region: "AB", country: "CA" };
      expect(yield* rpc.taxForShipTo(home)).toMatchObject({ taxCode, problem: "retired" });
      yield* rpc
        .saveProvinceTaxCodes({ codes: [{ place: "PE", taxCode: hst }] })
        .pipe(refusedAs("UnknownReference"));
    },
  );
});
