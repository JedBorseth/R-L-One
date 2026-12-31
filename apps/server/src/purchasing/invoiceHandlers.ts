import {
  CurrentUser,
  Forbidden,
  PurchaseInvoiceRpcs,
  SupplierReturn,
  SupplierReturnRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { offsetPage } from "../shared/Paging.ts";
import { References } from "../shared/References.ts";
import { eachOf, withCosts } from "../stock/redact.ts";
import { PurchaseInvoices } from "./PurchaseInvoices.ts";
import { SupplierReturns } from "./SupplierReturns.ts";

const blankReturn = (r: SupplierReturn) =>
  new SupplierReturn({
    ...r,
    value: null,
    billedOn: r.billedOn.map((invoice) => ({ ...invoice, value: null })),
  });

export const SupplierReturnHandlers = SupplierReturnRpcs.toLayer(
  Effect.gen(function* () {
    const returns = yield* SupplierReturns;
    return {
      returnToSupplier: (input) => returns.returnToSupplier(input).pipe(withCosts(blankReturn)),
      cancelSupplierReturn: ({ id, reason }) =>
        returns.cancel(id, reason).pipe(withCosts(blankReturn)),
      listSupplierReturns: (input) => returns.list(input).pipe(withCosts(eachOf(blankReturn))),
    };
  }),
).pipe(Layer.provide(SupplierReturns.layer));

/** Supplier invoices are values through and through: they need `costs.view` as well. */
const withCostAccess = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const user = yield* CurrentUser;
    if (!user.can("costs.view")) return yield* new Forbidden({ permission: "costs.view" });
    return yield* effect;
  });

export const PurchaseInvoiceHandlers = PurchaseInvoiceRpcs.toLayer(
  Effect.gen(function* () {
    const invoices = yield* PurchaseInvoices;
    return {
      listUnallocatedReceipts: (input) => withCostAccess(invoices.unallocated(input)),
      receivedNotInvoiced: (input) => withCostAccess(invoices.receivedNotInvoiced(input)),
      billedNotReceived: (input) => withCostAccess(invoices.billedNotReceived(input)),
      listPurchaseVariances: (input) => withCostAccess(invoices.variances(input)),
      listUnbilledPurchaseCharges: (input) => withCostAccess(invoices.unbilledCharges(input)),
      listLandedCosts: (input) => withCostAccess(invoices.landedCosts(input)),
      recordSupplierCredit: (input) => withCostAccess(invoices.recordCredit(input)),
      getSupplierPostingTotals: (input) => withCostAccess(invoices.postingTotals(input)),
      allocatePurchaseInvoice: (input) => withCostAccess(invoices.allocate(input)),
      updatePurchaseInvoice: (input) => withCostAccess(invoices.update(input)),
      removePurchaseInvoiceLine: ({ id }) => withCostAccess(invoices.removeLine(id)),
      listPurchaseInvoices: (input) => withCostAccess(invoices.list(input)),
      pagePurchaseInvoices: (input) => withCostAccess(offsetPage(invoices.list, input)),
      purchaseInvoiceTotals: (input) => withCostAccess(invoices.totals(input)),
      exportPurchaseInvoiceLines: (input) => withCostAccess(invoices.exportLines(input)),
      getPurchaseInvoice: ({ id }) => withCostAccess(invoices.get(id)),
      markPurchaseInvoicesPosted: ({ ids, postingRef }) =>
        withCostAccess(invoices.markPosted(ids, postingRef)),
      markPurchaseInvoicesExported: ({ ids, corrected }) =>
        withCostAccess(invoices.markExported(ids, corrected ?? false)),
      undoPurchaseInvoicesPosted: ({ ids, reason }) =>
        withCostAccess(invoices.undoPosted(ids, reason)),
    };
  }),
).pipe(Layer.provide(PurchaseInvoices.layer.pipe(Layer.provide(References.layer))));
