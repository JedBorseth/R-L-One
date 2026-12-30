import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  FinanceRpcs,
  InvoiceRpcs,
  ReferenceRpcs,
  SalesOrderRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { FinanceHandlers } from "../src/finance/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { ReferenceHandlers } from "../src/reference/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Income accounts and charge items (docs/finance.md, "Income accounts and charge items"):
 * accounting keeps both on Setup > Codes; each invoice line is charged to an account, shown
 * to staff and in the export. The default account is company-wide, so every test that sets
 * one runs rolled back.
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const customer = () =>
  Effect.gen(function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    return { customerCode, taxCode };
  });

/** A new income account, made the default when `isDefault`. */
const account = (isDefault = false) =>
  Effect.gen(function* () {
    const codes = yield* RpcTest.makeClient(ReferenceRpcs);
    const code = zz("IA");
    yield* codes.upsertReferenceCode({
      kind: "income_account",
      code,
      description: `Account ${code}`,
      attributes: isDefault ? { isDefault: true } : {},
    });
    return code;
  });

/** A despatch invoice for 100 boxes at 2.00, plus an order charge. */
const despatchInvoice = (customerCode: string, styleNo?: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { specVersionId } = yield* fixtures.spec(customerCode);
    if (styleNo !== undefined) {
      yield* sql`
        UPDATE spec_versions SET style_id = (SELECT min(id) FROM styles WHERE style_no = ${styleNo})
        WHERE id = ${specVersionId}
      `;
    }
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${customerCode})`;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', 100, 2, '2026-12-01')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    yield* sql`
      INSERT INTO sales_order_charges (order_no, description, value)
      VALUES (${orderNo}, 'ZZ plates', 40)
    `;
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: 100,
      unitCost: 1,
      reference: "test stock",
    });
    const despatch = yield* (yield* RpcTest.makeClient(DespatchRpcs)).createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: line!.id, quantity: 100 }],
    });
    return despatch.invoiceNo!;
  }).pipe(Effect.orDie);

layer(
  testLayer(
    Layer.mergeAll(
      ReferenceHandlers,
      InvoiceHandlers,
      DespatchHandlers,
      FinanceHandlers,
      SalesOrderHandlers,
    ),
  ),
)("charge items and income accounts", (it) => {
  it.effect("keeps one default income account and checks a charge item's codes", () =>
    rolledBack(
      Effect.gen(function* () {
        const codes = yield* RpcTest.makeClient(ReferenceRpcs);
        const first = yield* account(true);
        const second = yield* account(true);
        const accounts = yield* codes.listReferenceCodes({ kind: "income_account", limit: 500 });
        expect(accounts.filter((a) => a.attributes.isDefault === true).map((a) => a.code)).toEqual([
          second,
        ]);
        // The default can't just be unticked: another account takes it over instead.
        const unticked = yield* codes
          .upsertReferenceCode({ kind: "income_account", code: second, attributes: {} })
          .pipe(Effect.flip);
        expect(unticked._tag).toBe("ValidationFailed");

        const charge = zz("CH");
        const saved = yield* codes.upsertReferenceCode({
          kind: "charge_type",
          code: charge,
          description: "ZZ admin fee",
          attributes: { incomeAccount: first, price: 25, priceUnit: "EAC" },
        });
        expect(saved.attributes).toEqual({ incomeAccount: first, price: 25, priceUnit: "EAC" });
        const unknownAccount = yield* codes
          .upsertReferenceCode({
            kind: "charge_type",
            code: charge,
            attributes: { incomeAccount: zz("NOPE") },
          })
          .pipe(Effect.flip);
        expect(unknownAccount).toMatchObject({ _tag: "ValidationFailed" });
        expect(unknownAccount.message).toMatch(/not an active income account/);
        const misspelt = yield* codes
          .upsertReferenceCode({ kind: "charge_type", code: charge, attributes: { prcie: 1 } })
          .pipe(Effect.flip);
        expect(misspelt._tag).toBe("ValidationFailed");

        // Staff without prices.view don't see a charge item's price.
        const [blind] = (yield* codes
          .listReferenceCodes({ kind: "charge_type", limit: 500 })
          .pipe(asRoles(["production"]))).filter((c) => c.code === charge);
        expect(blind!.attributes).toEqual({ incomeAccount: first, priceUnit: "EAC" });
      }),
    ),
  );

  it.effect("keeps one charge item for each kind of one-time charge on a quote", () =>
    rolledBack(
      Effect.gen(function* () {
        const codes = yield* RpcTest.makeClient(ReferenceRpcs);
        const save = (code: string, quoteCharges: ReadonlyArray<"die" | "plates">) =>
          codes.upsertReferenceCode({
            kind: "charge_type",
            code,
            description: "ZZ",
            attributes: { quoteCharges, noCommission: true },
          });
        const [first, second] = [zz("CH"), zz("CH")];
        yield* save(first, ["die", "plates"]);
        yield* save(second, ["die"]);
        const items = yield* codes.listReferenceCodes({ kind: "charge_type", limit: 500 });
        const kindsOf = (code: string) =>
          items.find((i) => i.code === code)?.attributes.quoteCharges;
        expect([kindsOf(first), kindsOf(second)]).toEqual([["plates"], ["die"]]);
        for (const kind of ["die", "plates", "tooling", "setup", "freight"])
          expect(
            items.filter((i) =>
              (i.attributes.quoteCharges as string[] | undefined)?.includes(kind),
            ),
          ).toHaveLength(1);
      }),
    ),
  );

  it.effect("lets accounting keep accounts and charge items, and no other codes", () =>
    rolledBack(
      Effect.gen(function* () {
        const codes = yield* RpcTest.makeClient(ReferenceRpcs);
        const asAccounts = asRoles(["accounts"]);
        const code = zz("IA");
        yield* codes
          .upsertReferenceCode({ kind: "income_account", code, description: "ZZ sales" })
          .pipe(asAccounts);
        yield* codes
          .upsertReferenceCode({ kind: "charge_type", code: zz("CH"), description: "ZZ fee" })
          .pipe(asAccounts);
        const retired = yield* codes
          .setReferenceCodeActive({ kind: "income_account", code, active: false })
          .pipe(asAccounts);
        expect(retired.active).toBe(false);

        const rep = yield* codes
          .upsertReferenceCode({ kind: "rep", code: zz("R"), description: "ZZ rep" })
          .pipe(asAccounts, Effect.flip);
        expect(rep).toMatchObject({ _tag: "Forbidden", permission: "setup.edit" });
        const retireRep = yield* codes
          .setReferenceCodeActive({ kind: "unit", code: "EAC", active: false })
          .pipe(asAccounts, Effect.flip);
        expect(retireRep._tag).toBe("Forbidden");
        const readOnly = yield* codes
          .upsertReferenceCode({ kind: "income_account", code: zz("IA") })
          .pipe(asRoles(["readonly"]), Effect.flip);
        expect(readOnly._tag).toBe("Forbidden");
      }),
    ),
  );

  it.effect("fills a manual invoice line from a charge item and charges it to its account", () =>
    rolledBack(
      Effect.gen(function* () {
        const codes = yield* RpcTest.makeClient(ReferenceRpcs);
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const { customerCode, taxCode } = yield* customer();
        const goodsAccount = yield* account(true);
        const feeAccount = yield* account();
        const otherAccount = yield* account();
        const feeTax = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 0 });
        const fee = zz("CH");
        yield* codes.upsertReferenceCode({
          kind: "charge_type",
          code: fee,
          description: "ZZ admin fee",
          attributes: { incomeAccount: feeAccount, price: 25, taxCode: feeTax },
        });
        const plain = zz("CH");
        yield* codes.upsertReferenceCode({
          kind: "charge_type",
          code: plain,
          description: "ZZ tariff charge",
        });

        const invoice = yield* invoices.createManualInvoice({
          customerCode,
          lines: [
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
          ],
        });
        expect(invoice.lines.map((l) => [l.description, l.price, l.taxCode])).toEqual([
          ["ZZ admin fee", 25, feeTax],
          ["ZZ admin fee, rush", 40, taxCode],
          ["ZZ tariff charge", 12.5, taxCode],
          ["ZZ sundries", 5, taxCode],
        ]);
        expect(invoice.lines.map((l) => l.incomeAccount)).toEqual([
          feeAccount,
          otherAccount,
          goodsAccount,
          goodsAccount,
        ]);
        expect(invoice.lines[0]!).toMatchObject({
          goodsValue: 50,
          taxValue: 0,
          incomeAccountName: `Account ${feeAccount}`,
        });

        // Still pending: the account can be changed, and only to an active account.
        const changed = yield* invoices.updatePendingInvoice({
          invoiceNo: invoice.invoiceNo,
          lines: [{ invoiceLineId: invoice.lines[3]!.id, incomeAccount: feeAccount }],
        });
        expect(changed.lines[3]!.incomeAccount).toBe(feeAccount);
        expect(changed.lines[3]!.goodsValue).toBe(5);
        const unknown = yield* invoices
          .updatePendingInvoice({
            invoiceNo: invoice.invoiceNo,
            lines: [{ invoiceLineId: invoice.lines[3]!.id, incomeAccount: zz("NOPE") }],
          })
          .pipe(Effect.flip);
        expect(unknown).toMatchObject({
          _tag: "UnknownReference",
          field: "lines[0].incomeAccount",
        });
      }),
    ),
  );

  it.effect("refuses a line that names a part and a charge item, or an unknown one", () =>
    Effect.gen(function* () {
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode } = yield* customer();
      const { specVersionId } = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      const charge = yield* fixtures.referenceCode("charge_type", zz("CH"), {});
      const both = yield* invoices
        .createManualInvoice({
          customerCode,
          lines: [{ description: "x", quantity: 1, price: 1, partId, chargeType: charge }],
        })
        .pipe(Effect.flip);
      expect(both._tag).toBe("ValidationFailed");
      const unknown = yield* invoices
        .createManualInvoice({
          customerCode,
          lines: [{ description: "x", quantity: 1, price: 1, chargeType: zz("NOPE") }],
        })
        .pipe(Effect.flip);
      expect(unknown).toMatchObject({ _tag: "UnknownReference", field: "lines[0].chargeType" });
      const noPrice = yield* invoices
        .createManualInvoice({
          customerCode,
          lines: [{ description: "", quantity: 1, chargeType: charge }],
        })
        .pipe(Effect.flip);
      expect(noPrice).toMatchObject({ _tag: "ValidationFailed" });
      const noAccount = yield* invoices
        .createManualInvoice({
          customerCode,
          lines: [{ description: "x", quantity: 1, price: 1, incomeAccount: zz("NOPE") }],
        })
        .pipe(Effect.flip);
      expect(noAccount).toMatchObject({
        _tag: "UnknownReference",
        field: "lines[0].incomeAccount",
      });
    }),
  );

  it.effect("charges a line to the account of its item's style, or of what it is", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const codes = yield* RpcTest.makeClient(ReferenceRpcs);
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const { customerCode } = yield* customer();
        const [byDefault, boxes, charges, boughtIn] = [
          yield* account(true),
          yield* account(),
          yield* account(),
          yield* account(),
        ];
        const styleNo = zz("ST").slice(0, 10);
        yield* sql`INSERT INTO flutes (code) VALUES ('ZZF') ON CONFLICT (code) DO NOTHING`;
        yield* sql`
          INSERT INTO styles (style_no, flute_code, description)
          VALUES (${styleNo}, 'ZZF', 'ZZ tray')
        `;
        const invoiceLines = Effect.gen(function* () {
          const invoiceNo = yield* despatchInvoice(customerCode, styleNo);
          return (yield* invoices.getInvoice({ invoiceNo })).lines.map((l) => l.incomeAccount);
        });

        yield* finance.setIncomeAccountRule({ appliesTo: "style", styleNo, incomeAccount: boxes });
        const rules = yield* finance.setIncomeAccountRule({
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
        yield* finance.setIncomeAccountRule({ appliesTo: "noStyle", incomeAccount: boughtIn });
        const [part] = yield* sql`
          INSERT INTO parts (part_no, kind, description) VALUES (${zz("O")}, 'other', 'ZZ tape')
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        const manual = yield* invoices.createManualInvoice({
          customerCode,
          lines: [
            { description: "ZZ tape", quantity: 1, price: 5, costPrice: 1, partId: part!.id },
            { description: "ZZ sundries", quantity: 1, price: 5 },
          ],
        });
        expect(manual.lines.map((l) => l.incomeAccount)).toEqual([boughtIn, byDefault]);

        // A retired account is passed over, and so is a rule taken off.
        yield* codes.setReferenceCodeActive({
          kind: "income_account",
          code: boxes,
          active: false,
        });
        const listed = yield* finance.listIncomeAccountRules();
        expect(listed.find((r) => r.styleNo === styleNo)?.accountActive).toBe(false);
        yield* finance.setIncomeAccountRule({ appliesTo: "orderCharge", incomeAccount: null });
        expect(yield* invoiceLines).toEqual([byDefault, byDefault]);

        const retired = yield* finance
          .setIncomeAccountRule({ appliesTo: "pallets", incomeAccount: boxes })
          .pipe(Effect.flip);
        expect(retired._tag).toBe("UnknownReference");
        const noStyle = yield* finance
          .setIncomeAccountRule({ appliesTo: "style", styleNo: zz("NO"), incomeAccount: charges })
          .pipe(Effect.flip);
        expect(noStyle._tag).toBe("NotFound");
        const readOnly = yield* finance
          .setIncomeAccountRule({ appliesTo: "pallets", incomeAccount: charges })
          .pipe(asRoles(["readonly"]), Effect.flip);
        expect(readOnly._tag).toBe("Forbidden");
      }),
    ),
  );

  it.effect("charges an order's charge to its charge item, and an item to its own account", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const codes = yield* RpcTest.makeClient(ReferenceRpcs);
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
        const standard = yield* account(true);
        const tooling = yield* account();
        const own = yield* account();
        const chargeType = zz("CH");
        yield* codes.upsertReferenceCode({
          kind: "charge_type",
          code: chargeType,
          description: "ZZ tooling",
          attributes: { incomeAccount: tooling },
        });
        const { customerCode } = yield* customer();
        const invoiceNo = yield* despatchInvoice(customerCode);
        const lineAccounts = (no: number) =>
          invoices
            .getInvoice({ invoiceNo: no })
            .pipe(Effect.map((i) => i.lines.map((l) => l.incomeAccount)));
        expect(yield* lineAccounts(invoiceNo)).toEqual([standard, standard]);

        const [line] = (yield* invoices.getInvoice({ invoiceNo })).lines;
        yield* finance.setItemAccounts({
          partId: line!.partId!,
          incomeAccount: own,
          assetAccount: "",
          costAccount: "ZZ-5010",
        });
        const [order] = yield* sql`
          INSERT INTO sales_orders (order_no, customer_code)
          VALUES (${yield* (yield* Sequences).next("sales_order")}, ${customerCode})
          RETURNING order_no AS id
        `.pipe(Effect.flatMap(decodeIds));
        const [orderLine] = yield* sql`
          INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                         due_on)
          VALUES (${order!.id}, 1, ${line!.partId!}, 'sales_only', 10, 2, '2026-12-01')
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        const unknown = yield* orders
          .setOrderCharges({
            orderNo: order!.id,
            charges: [{ description: "ZZ", value: 1, chargeType: zz("NO") }],
          })
          .pipe(Effect.flip);
        expect(unknown._tag).toBe("UnknownReference");
        const saved = yield* orders.setOrderCharges({
          orderNo: order!.id,
          charges: [{ description: "ZZ cutting die, 2 up", value: 90, chargeType }],
        });
        expect(saved).toMatchObject([{ description: "ZZ cutting die, 2 up", chargeType }]);
        yield* (yield* StockLedger).receive({
          type: "production_receipt",
          partId: line!.partId!,
          quantity: 10,
          unitCost: 1,
          reference: "test stock",
        });
        const despatch = yield* (yield* RpcTest.makeClient(DespatchRpcs)).createDespatch({
          customerCode,
          lines: [{ salesOrderLineId: orderLine!.id, quantity: 10 }],
        });
        expect(yield* lineAccounts(despatch.invoiceNo!)).toEqual([own, tooling]);

        // The file names what the goods cost is charged to; the totals agree with the file.
        yield* invoices.issueInvoices({ invoiceNos: [despatch.invoiceNo!] });
        const input = { invoiceNos: [despatch.invoiceNo!] };
        const rows = yield* finance.exportInvoiceLines(input);
        expect(rows.map((r) => r.costAccount)).toEqual(["ZZ-5010", ""]);
        const totals = yield* finance.getPostingTotals(input);
        expect(totals.currencies).toMatchObject([{ invoices: 1, net: 110, total: 115.5 }]);
        expect(totals.byAccount.map((a) => [a.key, a.net]).sort()).toEqual(
          [
            [own, 20],
            [tooling, 90],
          ].sort(),
        );
        expect(totals.exceptions).toEqual([]);
      }),
    ),
  );

  it.effect("charges despatch lines to the default and a credit to the line it credits", () =>
    rolledBack(
      Effect.gen(function* () {
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const { customerCode } = yield* customer();
        const goodsAccount = yield* account(true);
        const otherAccount = yield* account();
        const invoiceNo = yield* despatchInvoice(customerCode);
        const invoice = yield* invoices.getInvoice({ invoiceNo });

        yield* invoices.issueInvoices({ invoiceNos: [invoiceNo] });
        const amended = yield* finance.amendIssuedInvoice({
          invoiceNo,
          reason: "ZZ plates are other income",
          lines: [{ invoiceLineId: invoice.lines[1]!.id, incomeAccount: otherAccount }],
        });
        expect(amended.lines[1]).toMatchObject({ incomeAccount: otherAccount, goodsValue: 40 });
        const history = yield* finance.listInvoiceAmendments({ invoiceNo });
        expect(history.map((h) => [h.field, h.oldValue, h.newValue])).toEqual([
          ["incomeAccount", goodsAccount, otherAccount],
        ]);

        const credit = yield* invoices.createCreditNote({
          invoiceNo,
          narrative: "ZZ plates not needed",
          goodsBack: "not_returned",
          lines: [{ invoiceLineId: invoice.lines[1]!.id, quantity: 1 }],
        });
        expect(credit.lines[0]!.incomeAccount).toBe(otherAccount);
        yield* invoices.issueInvoices({ invoiceNos: [credit.invoiceNo] });

        // The export names each line's account, which accounting keys it to.
        const rows = yield* finance.exportInvoiceLines({
          invoiceNos: [invoiceNo, credit.invoiceNo],
        });
        expect(rows.map((r) => [r.invoiceNo, r.lineNo, r.incomeAccount, r.goodsValue])).toEqual([
          [invoiceNo, 1, goodsAccount, 200],
          [invoiceNo, 2, otherAccount, 40],
          [credit.invoiceNo, 1, otherAccount, -40],
        ]);
        expect(rows[0]!.incomeAccountName).toBe(`Account ${goodsAccount}`);
      }),
    ),
  );
});
