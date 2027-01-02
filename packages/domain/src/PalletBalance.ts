import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  InvalidState,
  IsoDate,
  ListPage,
  NotFound,
  PageRequest,
  RowId,
  ValidationFailed,
} from "./Common.ts";
import { InvoiceStatus } from "./Invoice.ts";

/**
 * Customers' empty pallets, for accounts (docs/empty-pallets.md, "Pallets collected from
 * customers"). A collection a driver counted on a BOL waits until accounts link the credit note for
 * it or say why none is due. A pallet collected earns a credit at the price it was billed at, up to
 * the number billed and not credited yet. RL One only prompts: accounts raise the credit note.
 */

/** `reason` says why none is due. */
export const PalletSettlement = Schema.Struct({
  creditNoteNo: Schema.NullOr(RowId),
  creditNoteStatus: Schema.NullOr(InvoiceStatus),
  reason: Schema.String,
  at: Schema.Date,
  by: Schema.NullOr(Schema.String),
});

/** From one invoice, at the price it billed them at. */
export const PalletCreditDue = Schema.Struct({
  invoiceNo: RowId,
  currencyCode: Schema.String,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  quantity: Schema.Number,
  /** Each, and for all of them, before tax. Null for staff without `prices.view`. */
  price: Schema.NullOr(Schema.Number),
  value: Schema.NullOr(Schema.Number),
});
export type PalletCreditDue = typeof PalletCreditDue.Type;

/** On one BOL. */
export const PalletCollection = Schema.Struct({
  despatchNo: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  collectedOn: IsoDate,
  /** As counted; the size's code when it has no description. */
  sizes: Schema.Array(Schema.Struct({ size: Schema.String, quantity: Schema.Int })),
  quantity: Schema.Int,
  /**
   * While they wait: the customer's oldest pallets billed and not credited, after those its earlier
   * collections take. Fewer than `quantity` when the rest were never billed, or are credited
   * already.
   */
  creditDue: Schema.Array(PalletCreditDue),
  /** Null while it waits. A count changed since, or a credit note voided, brings it back. */
  settled: Schema.NullOr(PalletSettlement),
});
export type PalletCollection = typeof PalletCollection.Type;

export const PalletBalance = Schema.Struct({
  customerCode: Schema.String,
  customerName: Schema.String,
  /** The pallet charges of invoices, manual ones too, that are not void. */
  billed: Schema.Number,
  /** By drivers, on BOLs. */
  collected: Schema.Int,
  /**
   * The pallet charges of credit notes that are not void, and the whole collection for one that
   * settles it and has none.
   */
  credited: Schema.Number,
  /** Collected and still waiting for accounts. */
  toCredit: Schema.Int,
});
export type PalletBalance = typeof PalletBalance.Type;

const CollectionFilter = {
  customerCode: Schema.optionalKey(AccountCode),
  /** For accounts (true), or only those dealt with (false). */
  waiting: Schema.optionalKey(Schema.Boolean),
};
export const ListPalletCollectionsInput = Schema.Struct(CollectionFilter);
export type ListPalletCollectionsInput = typeof ListPalletCollectionsInput.Type;

export class PalletBalanceRpcs extends RpcGroup.make(
  Rpc.make("pagePalletCollections", {
    payload: { ...CollectionFilter, ...PageRequest },
    success: ListPage(PalletCollection),
  }),
  /** Most still out first. */
  Rpc.make("listPalletBalances", {
    payload: { customerCode: Schema.optionalKey(AccountCode) },
    success: Schema.Array(PalletBalance),
  }),
  /**
   * `creditNoteNo`, or `reason` why none is due. Both null puts the collection back on the list.
   */
  Rpc.make("settlePalletCollection", {
    payload: {
      despatchNo: RowId,
      creditNoteNo: Schema.NullOr(RowId),
      reason: Schema.NullOr(Schema.String.check(Schema.isMaxLength(500))),
    },
    success: PalletCollection,
    /**
     * InvalidState: no pallets were collected on it. ValidationFailed: a blank reason, both a
     * credit note and a reason, or not a live credit note of the customer's.
     */
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
).middleware(Authentication) {}
