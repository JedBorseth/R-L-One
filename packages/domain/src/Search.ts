import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { IsoDate } from "./Common.ts";
import type { Permission } from "./Permissions.ts";

/** What the ⌘K menu finds, in the order the groups are listed. */
export const SEARCH_KINDS = [
  "customer",
  "order",
  "job",
  "quote",
  "spec",
  "purchase_order",
  "despatch",
  "invoice",
  "supplier",
  "part",
  "pallet",
  "contact",
  "supplier_contact",
  "goods_receipt",
  "supplier_invoice",
  "die",
  "plate",
  "trip",
  "collection_trip",
  "customer_return",
  "supplier_return",
  "sample",
  "customer_request",
  "quote_request",
  "supplier_request",
  "complaint",
] as const;

export const SearchKind = Schema.Literals(SEARCH_KINDS);
export type SearchKind = typeof SearchKind.Type;

/**
 * The permission the kind's screen needs. `globalSearch` is open to any active member of staff and
 * leaves out the kinds they can't open.
 */
export const SEARCH_KIND_PERMISSIONS: { readonly [Kind in SearchKind]: Permission } = {
  customer: "sales.view",
  order: "orders.view",
  job: "production.view",
  quote: "quotes.view",
  spec: "estimating.view",
  purchase_order: "purchasing.view",
  despatch: "despatch.view",
  invoice: "invoicing.view",
  supplier: "purchasing.view",
  part: "stock.view",
  pallet: "stock.view",
  contact: "sales.view",
  supplier_contact: "purchasing.view",
  goods_receipt: "purchasing.view",
  supplier_invoice: "costs.view",
  die: "tooling.view",
  plate: "tooling.view",
  trip: "despatch.view",
  collection_trip: "despatch.view",
  customer_return: "despatch.view",
  supplier_return: "purchasing.view",
  sample: "estimating.view",
  customer_request: "sales.view",
  quote_request: "sales.view",
  supplier_request: "purchasing.view",
  complaint: "orders.view",
};

export const SEARCH_HITS_PER_KIND = 5;

/** It never carries a price or a cost. */
export const SearchHit = Schema.Struct({
  kind: SearchKind,
  /** What the record's page is opened by: its document number, its account code, or a row id. */
  key: Schema.String,
  /** As people know it ("1042", "ZZACME", a part number, a sample's item); "" for a contact. */
  number: Schema.String,
  /** A name, or a description of the goods. May be "". */
  title: Schema.String,
  /** More to tell it apart: the account's name, the customer's PO number, an email. May be "". */
  subtitle: Schema.String,
  /** The customer or supplier it belongs to; a contact opens this account. */
  accountCode: Schema.NullOr(Schema.String),
  /** The record's own status word; "" when its kind has none. */
  status: Schema.String,
  /** Still being worked on, so listed before finished ones. */
  isOpen: Schema.Boolean,
  date: Schema.NullOr(IsoDate),
  /** Of a sales order: its earliest line not all shipped. */
  dueOn: Schema.NullOr(IsoDate),
});
export type SearchHit = typeof SearchHit.Type;

export const GlobalSearchInput = Schema.Struct({
  /** Words that must all match, in any order. Blank finds nothing. */
  query: Schema.String.check(Schema.isMaxLength(100)),
  /** Left out, every kind. */
  kinds: Schema.optionalKey(Schema.Array(SearchKind)),
});
export type GlobalSearchInput = typeof GlobalSearchInput.Type;

export const GlobalSearchResult = Schema.Struct({
  /**
   * Up to `SEARCH_HITS_PER_KIND` of each kind, together. A kind holding an exact number or code
   * match comes first, then `SEARCH_KINDS` order. Within a kind: exact matches, then open records,
   * then the newest.
   */
  hits: Schema.Array(SearchHit),
  /** Nothing matched as typed: these are customers and suppliers with a similar name. */
  approximate: Schema.Boolean,
});
export type GlobalSearchResult = typeof GlobalSearchResult.Type;

export class SearchRpcs extends RpcGroup.make(
  Rpc.make("globalSearch", { payload: GlobalSearchInput, success: GlobalSearchResult }),
).middleware(Authentication) {}
