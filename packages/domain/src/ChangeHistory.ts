import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import type { Permission } from "./Permissions.ts";

/**
 * The record of changes (docs/change-history.md): who changed a record, when, and what each
 * field was before and after. Triggers in the database write it; these are the records whose
 * pages show it.
 */
export const HISTORY_KINDS = [
  "customer",
  "supplier",
  "spec",
  "quote",
  "salesOrder",
  "job",
  "purchaseOrder",
  "despatch",
  "invoice",
  "complaint",
  "supplierInvoice",
  "goodsReceipt",
  "supplierReturn",
  "customerReturn",
  "trip",
  "crmTask",
  "part",
  "tooling",
  "quoteRequest",
] as const;
export const HistoryKind = Schema.Literals(HISTORY_KINDS);
export type HistoryKind = typeof HistoryKind.Type;

/** What reading each kind's history needs: the same as opening the record. */
export const HISTORY_KIND_PERMISSIONS: { readonly [Kind in HistoryKind]: Permission } = {
  customer: "sales.view",
  supplier: "purchasing.view",
  spec: "estimating.view",
  quote: "estimating.view",
  salesOrder: "orders.view",
  job: "production.view",
  purchaseOrder: "purchasing.view",
  despatch: "despatch.view",
  invoice: "invoicing.view",
  complaint: "orders.view",
  supplierInvoice: "costs.view",
  goodsReceipt: "purchasing.view",
  supplierReturn: "purchasing.view",
  customerReturn: "despatch.view",
  trip: "despatch.view",
  crmTask: "sales.view",
  part: "stock.view",
  tooling: "production.view",
  quoteRequest: "sales.view",
};

/** The table each kind's records live in: where their own rows' history is filed. */
export const HISTORY_ROOT_TABLES: { readonly [Kind in HistoryKind]: string } = {
  customer: "customers",
  supplier: "suppliers",
  spec: "specs",
  quote: "quotes",
  salesOrder: "sales_orders",
  job: "works_orders",
  purchaseOrder: "purchase_orders",
  despatch: "despatch_notes",
  invoice: "invoices",
  complaint: "complaints",
  supplierInvoice: "purchase_invoices",
  goodsReceipt: "goods_receipts",
  supplierReturn: "supplier_returns",
  customerReturn: "customer_returns",
  trip: "trips",
  crmTask: "crm_tasks",
  part: "parts",
  tooling: "tooling",
  quoteRequest: "quote_requests",
};

export const ChangeAction = Schema.Literals(["insert", "update", "delete"]);
export type ChangeAction = typeof ChangeAction.Type;

/** One field of a change, its values written out for reading. */
export class FieldChange extends Schema.Class<FieldChange>("FieldChange")({
  /** The column, as the database names it (`due_on`); `historyFieldLabel` says it in words. */
  field: Schema.String,
  /** Null when the field was empty, or the row was new (or, for `after`, removed). */
  before: Schema.NullOr(Schema.String),
  after: Schema.NullOr(Schema.String),
  /**
   * The values are withheld: a price without `prices.view`, a cost without `costs.view`, or
   * a contact's details without `contacts.view`. That the field changed still shows.
   */
  hidden: Schema.Boolean,
}) {}

/** One row inserted, updated or deleted, as part of a record's history. */
export class ChangeHistoryEntry extends Schema.Class<ChangeHistoryEntry>("ChangeHistoryEntry")({
  id: Schema.Int,
  at: Schema.Date,
  action: ChangeAction,
  /** The table the row is in: the record's own, or a child's (`sales_order_lines`). */
  table: Schema.String,
  recordId: Schema.String,
  /** What a child row is called (its line number, a contact's surname), when it says. */
  label: Schema.NullOr(Schema.String),
  /** An `auth_user` id, `orderline-import`, the seed's user, or null when nobody was named. */
  actorId: Schema.NullOr(Schema.String),
  actorName: Schema.NullOr(Schema.String),
  /** The person made it through an AI connected to RL One (docs/mcp.md), not on screen. */
  viaAi: Schema.Boolean,
  /** Changed fields; on an insert or delete, the row's filled-in fields. Empty for an import. */
  fields: Schema.Array(FieldChange),
}) {}

export class ChangeHistoryPage extends Schema.Class<ChangeHistoryPage>("ChangeHistoryPage")({
  /** Newest first. */
  entries: Schema.Array(ChangeHistoryEntry),
  /** Pass as `before` for the next page; null when there is no more. */
  nextBefore: Schema.NullOr(Schema.Int),
}) {}

export const ListRecordHistoryInput = Schema.Struct({
  kind: HistoryKind,
  /**
   * The record as its page names it: a customer or supplier code, a spec's item number, or
   * a quote, order, job, purchase order, despatch, invoice, goods received note, return, trip,
   * complaint or quote request number. A supplier invoice, CRM task, stock part, die or plate is named by its row id.
   */
  key: Schema.NonEmptyString,
  /** An entry id from `nextBefore`: entries older than it. */
  before: Schema.optionalKey(Schema.Int),
  limit: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  ),
});
export type ListRecordHistoryInput = typeof ListRecordHistoryInput.Type;

export class ChangeHistoryRpcs extends RpcGroup.make(
  /**
   * A record's history and its child rows' (a sales order's lines, a customer's contacts),
   * newest first. A record with no history, or none at all, has an empty page. Needs the
   * permission that opens the record (`HISTORY_KIND_PERMISSIONS`).
   */
  Rpc.make("listRecordHistory", {
    payload: ListRecordHistoryInput,
    success: ChangeHistoryPage,
    error: Forbidden,
  }),
).middleware(Authentication) {}

/** What each recorded table's rows are called in a History list. */
export const HISTORY_TABLE_LABELS: Readonly<Record<string, string>> = {
  customers: "Customer",
  contacts: "Contact",
  delivery_addresses: "Delivery address",
  customer_prices: "Customer price",
  customer_price_bands: "Price break",
  credit_overrides: "Credit override",
  suppliers: "Supplier",
  supplier_contacts: "Contact",
  supplier_addresses: "Address",
  supplier_materials: "Material",
  supplier_material_price_bands: "Material price band",
  supplier_part_prices: "Part price",
  specs: "Spec",
  spec_versions: "Version",
  spec_qty_breaks: "Quantity break",
  spec_route_ops: "Route operation",
  spec_components: "Component",
  spec_charges: "Charge",
  spec_samples: "Sample",
  spec_documents: "Document",
  quotes: "Quote",
  quote_breaks: "Quantity break",
  sales_orders: "Order",
  sales_order_lines: "Line",
  sales_order_charges: "Charge",
  sales_order_notes: "Note",
  sales_order_call_offs: "Call-off",
  works_orders: "Job",
  job_operations: "Operation",
  production_bookings: "Booking",
  job_receipts: "Receipt",
  job_close_outs: "Reconciliation",
  material_issues: "Material issue",
  kit_job_components: "Kit component",
  purchase_orders: "Purchase order",
  purchase_order_lines: "Line",
  despatch_notes: "BOL",
  despatch_lines: "Line",
  despatch_pallets: "Pallet",
  despatch_proofs: "Proof of delivery",
  invoices: "Invoice",
  invoice_lines: "Line",
  order_line_price_changes: "Price change for line",
  complaints: "Complaint",
  complaint_links: "Link",
  purchase_invoices: "Supplier invoice",
  purchase_invoice_lines: "Line",
  goods_receipts: "Goods receipt",
  goods_receipt_lines: "Line",
  supplier_returns: "Return to supplier",
  customer_returns: "Return",
  customer_return_lines: "Line",
  trips: "Trip",
  crm_tasks: "CRM task",
  parts: "Part",
  tooling: "Tool",
  quote_requests: "Quote request",
  attachments: "File",
  comments: "Comment",
};

export const historyTableLabel = (table: string): string =>
  HISTORY_TABLE_LABELS[table] ?? sentence(table.replace(/s$/, ""));

/** Columns whose names don't read well as words. */
const FIELD_LABELS: Readonly<Record<string, string>> = {
  size_bytes: "Size in bytes",
  body: "Text",
  po_line_id: "PO line",
  qty: "Quantity",
  wo_no: "Job",
  po_no: "Purchase order",
  order_no: "Order",
  despatch_no: "BOL",
  invoice_no: "Invoice no.",
  item_no: "Item no.",
  spec_id: "Spec",
  part_id: "Item",
  to_part_id: "New item",
  from_part_no: "Old item",
  job_sheet_void_note: "Printed job sheet",
  pallet_id: "Pallet",
  customer_code: "Customer",
  supplier_code: "Supplier",
  machine_code: "Machine",
  delivery_address_id: "Delivery address",
  contact_id: "Contact",
  sales_order_line_id: "Order line",
  spec_sample_id: "Sample",
  job_operation_id: "Operation",
  customer_po: "Customer PO",
  tax_code: "Tax code",
  markup_pct: "Markup %",
  discount_pct: "Discount %",
  plussage_pct: "Plussage %",
  tax_rate_pct: "Tax rate %",
  margin_pct: "Margin %",
  overs_pct: "Overs %",
  total_cost_per_1000: "Cost per 1000",
  pallet_price: "Price per pallet",
  credit_note_no: "Credit note",
  return_no: "Return",
};

const sentence = (words: string): string => {
  const text = words.replace(/_/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/**
 * A column in words: `due_on` → "Due on", `length_16ths` → "Length", `rep_code` → "Rep",
 * `line_no` → "Line no.", `markup_pct` → "Markup %".
 */
export const historyFieldLabel = (field: string): string => {
  const known = FIELD_LABELS[field];
  if (known !== undefined) return known;
  return sentence(
    field
      .replace(/_16ths$/, "")
      .replace(/_code$/, "")
      .replace(/_pct$/, " %")
      .replace(/_no$/, " no.")
      .replace(/_id$/, ""),
  );
};
