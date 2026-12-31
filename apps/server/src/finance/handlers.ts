import { CurrentUser, FinanceRpcs, type InvoiceAmendment } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { redactInvoice } from "../invoicing/redact.ts";
import { offsetPage } from "../shared/Paging.ts";
import { References } from "../shared/References.ts";
import { AccountingCalendarRepo } from "./AccountingCalendarRepo.ts";
import { AccountingExports } from "./AccountingExports.ts";
import { CreditOverrides } from "./CreditOverrides.ts";
import { IncomeAccountRules } from "./IncomeAccountRules.ts";
import { InvoiceAmendments } from "./InvoiceAmendments.ts";
import { InvoiceExportRepo } from "./InvoiceExportRepo.ts";
import { ItemAccountsRepo } from "./ItemAccountsRepo.ts";
import { SalesByRepRepo } from "./SalesByRepRepo.ts";
import { SalesTaxRepo } from "./SalesTaxRepo.ts";
import { VoidInvoices } from "./VoidInvoices.ts";

const PRICE_FIELDS: ReadonlySet<InvoiceAmendment["field"]> = new Set(["price"]);

export const FinanceHandlers = FinanceRpcs.toLayer(
  Effect.gen(function* () {
    const calendar = yield* AccountingCalendarRepo;
    const exports = yield* InvoiceExportRepo;
    const given = yield* AccountingExports;
    const amendments = yield* InvoiceAmendments;
    const voids = yield* VoidInvoices;
    const overrides = yield* CreditOverrides;
    const salesTax = yield* SalesTaxRepo;
    const accountRules = yield* IncomeAccountRules;
    const itemAccounts = yield* ItemAccountsRepo;
    const salesByRep = yield* SalesByRepRepo;
    return {
      getAccountingCalendar: () => calendar.get,
      createAccountingYear: (input) => calendar.create(input),
      updateAccountingYear: (input) => calendar.update(input),
      createNextAccountingYear: ({ yearNo }) => calendar.createNext(yearNo),
      closeAccountingPeriod: ({ yearNo, periodNo }) => calendar.close(yearNo, periodNo),
      reopenAccountingPeriod: ({ yearNo, periodNo, reason }) =>
        calendar.reopen(yearNo, periodNo, reason),
      exportInvoiceLines: (input) =>
        Effect.gen(function* () {
          const rows = yield* exports.rows(input);
          const user = yield* CurrentUser;
          const prices = user.can("prices.view");
          const costs = user.can("costs.view");
          return rows.map((row) => ({
            ...row,
            price: prices ? row.price : null,
            goodsValue: prices ? row.goodsValue : null,
            taxValue: prices ? row.taxValue : null,
            invoiceGoods: prices ? row.invoiceGoods : null,
            invoiceTax: prices ? row.invoiceTax : null,
            invoiceTaxes: prices
              ? row.invoiceTaxes
              : row.invoiceTaxes.map((t) => ({ ...t, taxValue: null })),
            invoiceTotal: prices ? row.invoiceTotal : null,
            costPrice: costs ? row.costPrice : null,
          }));
        }),
      getPostingTotals: (input) => exports.totals(input),
      listAccountingExports: (input) => given.list(input),
      getSalesTaxSummary: (input) =>
        Effect.gen(function* () {
          const summary = yield* salesTax.summary(input);
          const user = yield* CurrentUser;
          return user.can("costs.view") ? summary : { ...summary, paid: null };
        }),
      listIncomeAccountRules: () => accountRules.list,
      setIncomeAccountRule: (input) => accountRules.set(input),
      listItemAccounts: () => itemAccounts.list,
      setItemAccounts: (input) => itemAccounts.set(input),
      salesByRep: (input) => salesByRep.report(input),
      getCommissionSettings: () => salesByRep.settings,
      setCommissionSettings: (input) => salesByRep.updateSettings(input),
      listVoidInvoices: (input) =>
        Effect.gen(function* () {
          const rows = yield* voids.list(input);
          const user = yield* CurrentUser;
          return user.can("prices.view") ? rows : rows.map((row) => ({ ...row, total: null }));
        }),
      amendIssuedInvoice: (input) =>
        Effect.gen(function* () {
          const invoice = yield* amendments.amend(input);
          return redactInvoice(yield* CurrentUser, invoice);
        }),
      listInvoiceAmendments: ({ invoiceNo }) =>
        Effect.gen(function* () {
          const rows = yield* amendments.list(invoiceNo);
          const user = yield* CurrentUser;
          const hidden = (field: InvoiceAmendment["field"]) =>
            (PRICE_FIELDS.has(field) && !user.can("prices.view")) ||
            (field === "costPrice" && !user.can("costs.view"));
          return rows.map((row) =>
            hidden(row.field) ? { ...row, oldValue: "", newValue: "" } : row,
          );
        }),
      listCreditOverrides: (input) => overrides.list(input),
      pageCreditOverrides: (input) => offsetPage(overrides.list, input),
      createCreditOverride: (input) => overrides.create(input),
      cancelCreditOverride: ({ id }) => overrides.cancel(id),
    };
  }),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      AccountingCalendarRepo.layer,
      InvoiceExportRepo.layer,
      AccountingExports.layer,
      VoidInvoices.layer,
      CreditOverrides.layer,
      SalesTaxRepo.layer,
      IncomeAccountRules.layer.pipe(Layer.provide(References.layer)),
      ItemAccountsRepo.layer.pipe(Layer.provide(References.layer)),
      SalesByRepRepo.layer,
      InvoiceAmendments.layer.pipe(Layer.provide(InvoiceStore.layer)),
    ),
  ),
);
