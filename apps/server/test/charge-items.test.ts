import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { draftInvoice, shipped, taxedCustomer } from "./office-records.ts";
import { creditLines, intoStock, newItem, salesOrder, shipLines } from "./records.ts";
import {
  asRoles,
  type Columns,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  suite,
  zz,
} from "./support.ts";

/**
 * Income accounts and charge items (docs/finance.md, "Income accounts and charge items"):
 * accounting keeps both on Setup > Codes; each invoice line is charged to an account, shown
 * to staff and in the export. The default account is company-wide, so every test that sets
 * one runs rolled back.
 */

/** A new income account, made the default when `isDefault`. */
const account = (isDefault = false) =>
  Effect.gen(function* () {
    const code = zz("IA");
    yield* rpc.upsertReferenceCode({
      kind: "income_account",
      code,
      description: `Account ${code}`,
      attributes: isDefault ? { isDefault: true } : {},
    });
    return code;
  });

/** A despatch invoice for 100 boxes at 2.00, plus an order charge; gives its number. */
const despatchInvoice = (customerCode: string, version: Columns = {}) =>
  shipped(
    customerCode,
    { quantity: 100, price: 2 },
    { version, order: { charges: [{ description: "ZZ plates", value: 40 }] } },
  ).pipe(Effect.map(({ invoiceNo }) => invoiceNo));

suite("charge items and income accounts", (it) => {
  it.rolledBack("keeps one default income account and checks a charge item's codes", function* () {
    const first = yield* account(true);
    const second = yield* account(true);
    const accounts = yield* rpc.listReferenceCodes({ kind: "income_account", limit: 500 });
    expect(accounts.filter((a) => a.attributes.isDefault === true).map((a) => a.code)).toEqual([
      second,
    ]);
    // The default can't just be unticked: another account takes it over instead.
    yield* rpc
      .upsertReferenceCode({ kind: "income_account", code: second, attributes: {} })
      .pipe(refusedAs("ValidationFailed"));

    const code = zz("CH");
    const save = (attributes: Record<string, unknown>) =>
      rpc.upsertReferenceCode({
        kind: "charge_type",
        code,
        description: "ZZ admin fee",
        attributes,
      });
    const saved = yield* save({ incomeAccount: first, price: 25, priceUnit: "EAC" });
    expect(saved.attributes).toEqual({ incomeAccount: first, price: 25, priceUnit: "EAC" });
    yield* save({ incomeAccount: zz("NOPE") }).pipe(
      refusedAs("ValidationFailed", "not an active income account"),
    );
    yield* save({ prcie: 1 }).pipe(refusedAs("ValidationFailed"));

    // Staff without prices.view don't see a charge item's price.
    const [blind] = (yield* rpc
      .listReferenceCodes({ kind: "charge_type", limit: 500 })
      .pipe(asRoles(["production"]))).filter((c) => c.code === code);
    expect(blind!.attributes).toEqual({ incomeAccount: first, priceUnit: "EAC" });
  });

  it.rolledBack("keeps one charge item for each kind of one-time charge on a quote", function* () {
    const save = (code: string, quoteCharges: ReadonlyArray<"die" | "plates">) =>
      rpc.upsertReferenceCode({
        kind: "charge_type",
        code,
        description: "ZZ",
        attributes: { quoteCharges, noCommission: true },
      });
    const [first, second] = [zz("CH"), zz("CH")];
    yield* save(first, ["die", "plates"]);
    yield* save(second, ["die"]);
    const items = yield* rpc.listReferenceCodes({ kind: "charge_type", limit: 500 });
    const kindsOf = (code: string) => items.find((i) => i.code === code)?.attributes.quoteCharges;
    expect([kindsOf(first), kindsOf(second)]).toEqual([["plates"], ["die"]]);
    for (const kind of ["die", "plates", "tooling", "setup", "freight"])
      expect(
        items.filter((i) => (i.attributes.quoteCharges as string[] | undefined)?.includes(kind)),
      ).toHaveLength(1);
  });

  it.rolledBack("lets accounting keep accounts and charge items, and no other codes", function* () {
    const code = zz("IA");
    const save = (kind: "income_account" | "charge_type" | "rep", itsCode = zz("X")) =>
      rpc.upsertReferenceCode({ kind, code: itsCode, description: "ZZ" });
    const asAccounts = asRoles(["accounts"]);
    yield* save("income_account", code).pipe(asAccounts);
    yield* save("charge_type").pipe(asAccounts);
    const retired = yield* rpc
      .setReferenceCodeActive({ kind: "income_account", code, active: false })
      .pipe(asAccounts);
    expect(retired.active).toBe(false);

    yield* save("rep").pipe(asAccounts, refusedAs("Forbidden", { permission: "setup.edit" }));
    yield* rpc
      .setReferenceCodeActive({ kind: "unit", code: "EAC", active: false })
      .pipe(asAccounts, refusedAs("Forbidden"));
    yield* save("income_account").pipe(asRoles(["readonly"]), refusedAs("Forbidden"));
  });

  it.rolledBack(
    "fills a manual invoice line from a charge item and charges it to its account",
    function* () {
      const { customerCode, taxCode } = yield* taxedCustomer(5);
      const goodsAccount = yield* account(true);
      const feeAccount = yield* account();
      const otherAccount = yield* account();
      const feeTax = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 0 });
      const fee = zz("CH");
      yield* rpc.upsertReferenceCode({
        kind: "charge_type",
        code: fee,
        description: "ZZ admin fee",
        attributes: { incomeAccount: feeAccount, price: 25, taxCode: feeTax },
      });
      const plain = zz("CH");
      yield* rpc.upsertReferenceCode({
        kind: "charge_type",
        code: plain,
        description: "ZZ tariff charge",
      });

      const invoice = yield* draftInvoice(customerCode, [
        // Everything from the charge item.
        { description: "", quantity: 2, chargeType: fee },
        // The line's own values win.
        {
          description: "ZZ admin fee, rush",
          quantity: 1,
          price: 40,
          taxCode,
          chargeType: fee,
          incomeAccount: otherAccount,
        },
        // A charge item with no account of its own: the default.
        { description: "", quantity: 1, price: 12.5, chargeType: plain },
        // A typed line.
        { description: "ZZ sundries", quantity: 1, price: 5 },
      ]);
      const { invoiceNo } = invoice;
      const typed = invoice.lines[3]!.id;
      expect(
        invoice.lines.map((l) => [l.description, l.price, l.taxCode, l.incomeAccount]),
      ).toEqual([
        ["ZZ admin fee", 25, feeTax, feeAccount],
        ["ZZ admin fee, rush", 40, taxCode, otherAccount],
        ["ZZ tariff charge", 12.5, taxCode, goodsAccount],
        ["ZZ sundries", 5, taxCode, goodsAccount],
      ]);
      expect(invoice.lines[0]!).toMatchObject({
        goodsValue: 50,
        taxValue: 0,
        incomeAccountName: `Account ${feeAccount}`,
      });

      // Still pending: the account can be changed, and only to an active account.
      const changed = yield* rpc.updatePendingInvoice({
        invoiceNo,
        lines: [{ invoiceLineId: typed, incomeAccount: feeAccount }],
      });
      expect(changed.lines[3]).toMatchObject({ incomeAccount: feeAccount, goodsValue: 5 });
      yield* rpc
        .updatePendingInvoice({
          invoiceNo,
          lines: [{ invoiceLineId: typed, incomeAccount: zz("NOPE") }],
        })
        .pipe(refusedAs("UnknownReference", { field: "lines[0].incomeAccount" }));
    },
  );

  it("refuses a line that names a part and a charge item, or an unknown one", function* () {
    const { customerCode, partId } = yield* newItem();
    const chargeType = yield* fixtures.referenceCode("charge_type", zz("CH"), {});
    const bill = (line: Partial<Parameters<typeof draftInvoice>[1][number]>) =>
      draftInvoice(customerCode, [{ description: "x", quantity: 1, price: 1, ...line }]);
    yield* bill({ partId, chargeType }).pipe(refusedAs("ValidationFailed"));
    yield* bill({ chargeType: zz("NOPE") }).pipe(
      refusedAs("UnknownReference", { field: "lines[0].chargeType" }),
    );
    yield* draftInvoice(customerCode, [{ description: "", quantity: 1, chargeType }]).pipe(
      refusedAs("ValidationFailed"),
    );
    yield* bill({ incomeAccount: zz("NOPE") }).pipe(
      refusedAs("UnknownReference", { field: "lines[0].incomeAccount" }),
    );
  });

  it.rolledBack(
    "charges a line to the account of its item's style, or of what it is",
    function* () {
      const { customerCode } = yield* taxedCustomer(5);
      const byDefault = yield* account(true);
      const boxes = yield* account();
      const charges = yield* account();
      const boughtIn = yield* account();
      const styleNo = zz("ST").slice(0, 10);
      yield* sql`INSERT INTO flutes (code) VALUES ('ZZF') ON CONFLICT (code) DO NOTHING`;
      const style = { styleNo, fluteCode: "ZZF", description: "ZZ tray" };
      const styleId = yield* insert("styles", style);
      const invoiceLines = Effect.gen(function* () {
        const invoiceNo = yield* despatchInvoice(customerCode, { styleId });
        return (yield* rpc.getInvoice({ invoiceNo })).lines.map((l) => l.incomeAccount);
      });

      yield* rpc.setIncomeAccountRule({ appliesTo: "style", styleNo, incomeAccount: boxes });
      const rules = yield* rpc.setIncomeAccountRule({
        appliesTo: "orderCharge",
        incomeAccount: charges,
      });
      expect(rules.find((r) => r.styleNo === styleNo)).toMatchObject({
        appliesTo: "style",
        styleDescription: "ZZ tray",
        incomeAccount: boxes,
        incomeAccountName: `Account ${boxes}`,
        accountActive: true,
      });
      expect(yield* invoiceLines).toEqual([boxes, charges]);

      // A bought-in item has no style.
      yield* rpc.setIncomeAccountRule({ appliesTo: "noStyle", incomeAccount: boughtIn });
      const tape = { kind: "other", partNo: zz("O"), description: "ZZ tape" };
      const partId = yield* insert("parts", tape);
      const manual = yield* draftInvoice(customerCode, [
        { description: "ZZ tape", quantity: 1, price: 5, costPrice: 1, partId },
        { description: "ZZ sundries", quantity: 1, price: 5 },
      ]);
      expect(manual.lines.map((l) => l.incomeAccount)).toEqual([boughtIn, byDefault]);

      // A retired account is passed over, and so is a rule taken off.
      yield* rpc.setReferenceCodeActive({
        kind: "income_account",
        code: boxes,
        active: false,
      });
      const listed = yield* rpc.listIncomeAccountRules();
      expect(listed.find((r) => r.styleNo === styleNo)?.accountActive).toBe(false);
      yield* rpc.setIncomeAccountRule({ appliesTo: "orderCharge", incomeAccount: null });
      expect(yield* invoiceLines).toEqual([byDefault, byDefault]);

      yield* rpc
        .setIncomeAccountRule({ appliesTo: "pallets", incomeAccount: boxes })
        .pipe(refusedAs("UnknownReference"));
      yield* rpc
        .setIncomeAccountRule({ appliesTo: "style", styleNo: zz("NO"), incomeAccount: charges })
        .pipe(refusedAs("NotFound"));
      yield* rpc
        .setIncomeAccountRule({ appliesTo: "pallets", incomeAccount: charges })
        .pipe(asRoles(["readonly"]), refusedAs("Forbidden"));
    },
  );

  it.rolledBack(
    "charges an order's charge to its charge item, and an item to its own account",
    function* () {
      const standard = yield* account(true);
      const tooling = yield* account();
      const own = yield* account();
      const chargeType = zz("CH");
      yield* rpc.upsertReferenceCode({
        kind: "charge_type",
        code: chargeType,
        description: "ZZ tooling",
        attributes: { incomeAccount: tooling },
      });
      const { customerCode } = yield* taxedCustomer(5);
      const invoiceNo = yield* despatchInvoice(customerCode);
      const lineAccounts = (no: number) =>
        rpc
          .getInvoice({ invoiceNo: no })
          .pipe(Effect.map((i) => i.lines.map((l) => l.incomeAccount)));
      expect(yield* lineAccounts(invoiceNo)).toEqual([standard, standard]);

      const partId = (yield* rpc.getInvoice({ invoiceNo })).lines[0]!.partId!;
      yield* rpc.setItemAccounts({
        partId,
        incomeAccount: own,
        assetAccount: "",
        costAccount: "ZZ-5010",
      });
      const { orderNo, lineId } = yield* salesOrder(customerCode, [
        { partId, orderType: "sales_only", quantity: 10, price: 2 },
      ]);
      yield* rpc
        .setOrderCharges({
          orderNo,
          charges: [{ description: "ZZ", value: 1, chargeType: zz("NO") }],
        })
        .pipe(refusedAs("UnknownReference"));
      const saved = yield* rpc.setOrderCharges({
        orderNo,
        charges: [{ description: "ZZ cutting die, 2 up", value: 90, chargeType }],
      });
      expect(saved).toMatchObject([{ description: "ZZ cutting die, 2 up", chargeType }]);
      yield* intoStock(partId, 10);
      const despatch = yield* shipLines(customerCode, [[lineId, 10]]);
      expect(yield* lineAccounts(despatch.invoiceNo!)).toEqual([own, tooling]);

      // The file names what the goods cost is charged to; the totals agree with the file.
      const input = { invoiceNos: [despatch.invoiceNo!] };
      yield* rpc.issueInvoices(input);
      const rows = yield* rpc.exportInvoiceLines(input);
      expect(rows.map((r) => r.costAccount)).toEqual(["ZZ-5010", ""]);
      const totals = yield* rpc.getPostingTotals(input);
      expect(totals.currencies).toMatchObject([{ invoices: 1, net: 110, total: 115.5 }]);
      expect(totals.byAccount.map((a) => [a.key, a.net]).sort()).toEqual(
        [
          [own, 20],
          [tooling, 90],
        ].sort(),
      );
      expect(totals.exceptions).toEqual([]);
    },
  );

  it.rolledBack(
    "charges despatch lines to the default and a credit to the line it credits",
    function* () {
      const { customerCode } = yield* taxedCustomer(5);
      const goodsAccount = yield* account(true);
      const otherAccount = yield* account();
      const invoiceNo = yield* despatchInvoice(customerCode);
      const invoice = yield* rpc.getInvoice({ invoiceNo });

      yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
      const amended = yield* rpc.amendIssuedInvoice({
        invoiceNo,
        reason: "ZZ plates are other income",
        lines: [{ invoiceLineId: invoice.lines[1]!.id, incomeAccount: otherAccount }],
      });
      expect(amended.lines[1]).toMatchObject({ incomeAccount: otherAccount, goodsValue: 40 });
      const history = yield* rpc.listInvoiceAmendments({ invoiceNo });
      expect(history.map((h) => [h.field, h.oldValue, h.newValue])).toEqual([
        ["incomeAccount", goodsAccount, otherAccount],
      ]);

      const credit = yield* creditLines(invoiceNo, [[invoice.lines[1]!.id, 1]]);
      expect(credit.lines[0]!.incomeAccount).toBe(otherAccount);
      yield* rpc.issueInvoices({ invoiceNos: [credit.invoiceNo] });

      // The export names each line's account, which accounting keys it to.
      const rows = yield* rpc.exportInvoiceLines({ invoiceNos: [invoiceNo, credit.invoiceNo] });
      expect(rows.map((r) => [r.invoiceNo, r.lineNo, r.incomeAccount, r.goodsValue])).toEqual([
        [invoiceNo, 1, goodsAccount, 200],
        [invoiceNo, 2, otherAccount, 40],
        [credit.invoiceNo, 1, otherAccount, -40],
      ]);
      expect(rows[0]!.incomeAccountName).toBe(`Account ${goodsAccount}`);
    },
  );
});
