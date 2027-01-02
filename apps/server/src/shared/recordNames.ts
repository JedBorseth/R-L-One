import { type CommentKind, tripLabel } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { rowsAs } from "./rows.ts";

/*
 * Records that take comments and can be watched, by kind and key, and what notifications call
 * them (docs/notifications.md).
 */

/** Kinds whose pages name them by a number. */
const NUMBERED: ReadonlySet<CommentKind> = new Set([
  "quote",
  "salesOrder",
  "job",
  "purchaseOrder",
  "despatch",
  "invoice",
  "supplierInvoice",
  "goodsReceipt",
  "supplierReturn",
  "customerReturn",
  "trip",
  "complaint",
  "crmTask",
  "quoteRequest",
  "designRequest",
]);

/** A record's key as comments and watches keep it: a number without leading zeros, a code in capitals. */
export const recordKey = (kind: CommentKind, key: string): string | null => {
  const trimmed = key.trim();
  if (NUMBERED.has(kind)) return /^\d{1,9}$/.test(trimmed) ? String(Number(trimmed)) : null;
  return trimmed === "" ? null : trimmed.toUpperCase();
};

/** A record, named for notifications. */
export interface RecordRef {
  readonly key: string;
  /** "Quote 1234 · ZZ Boxes Ltd". */
  readonly label: string;
  /** Its page, from the site's root. */
  readonly path: string;
  /** What a link to one of its comments starts its `#` with, when its page shows several records. */
  readonly anchor?: string;
}

/** What a kind's records are called, several of them, and where their pages are. */
export const RECORD_PAGES: {
  readonly [Kind in CommentKind]: {
    readonly word: string;
    readonly plural: string;
    readonly path: string;
  };
} = {
  customer: { word: "Customer", plural: "customers", path: "/customers" },
  supplier: { word: "Supplier", plural: "suppliers", path: "/suppliers" },
  spec: { word: "Item", plural: "items", path: "/specs" },
  quote: { word: "Quote", plural: "quotes", path: "/quotes" },
  salesOrder: { word: "Order", plural: "orders", path: "/orders" },
  job: { word: "Job", plural: "jobs", path: "/production" },
  purchaseOrder: { word: "PO", plural: "POs", path: "/purchasing" },
  despatch: { word: "BOL", plural: "BOLs", path: "/despatches" },
  invoice: { word: "Invoice", plural: "invoices", path: "/invoices" },
  supplierInvoice: {
    word: "Supplier invoice",
    plural: "supplier invoices",
    path: "/supplier-invoices",
  },
  goodsReceipt: { word: "GRN", plural: "goods received notes", path: "/goods-in" },
  supplierReturn: {
    word: "Return to supplier",
    plural: "returns to suppliers",
    path: "/reports/supplier-returns",
  },
  customerReturn: { word: "Return", plural: "returns", path: "/returns" },
  trip: { word: "Trip", plural: "trips", path: "/trips" },
  complaint: { word: "Complaint", plural: "complaints", path: "/complaints" },
  crmTask: { word: "CRM task", plural: "CRM tasks", path: "/crm" },
  quoteRequest: { word: "Quote request", plural: "quote requests", path: "/quote-requests" },
  designRequest: { word: "Design request", plural: "design requests", path: "/design-requests" },
};

const NameRow = Schema.Struct({
  key: Schema.String,
  name: Schema.NullOr(Schema.String),
  /**
   * What says which page the record is on, for one without a page of its own: a delivery trip's
   * day (null for a collection trip, which has its own), a supplier return's GRN.
   */
  on: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const readNames = rowsAs(NameRow);

const refOf = (kind: CommentKind, { key, name, on = null }: typeof NameRow.Type): RecordRef => {
  const { word, path } = RECORD_PAGES[kind];
  switch (kind) {
    case "trip": {
      const label = `Trip ${tripLabel(Number(key))}${name ? ` · ${name}` : ""}`;
      return on === null
        ? { key, label, path: `${path}/collections/${key}` }
        : { key, label, path: `${path}?date=${on}`, anchor: `trip-${key}-` };
    }
    case "supplierReturn":
      return {
        key,
        label: `${word} ${key} · ${name}`,
        path: `/goods-in/${on}`,
        anchor: `supplier-return-${key}-`,
      };
    // Named by its row's id, which means nothing to a reader.
    case "supplierInvoice":
      return { key, label: `${word} ${name}`, path: `${path}/${key}` };
    case "crmTask":
      return {
        key,
        label: `${word} · ${name}`,
        path: `${path}?task=${key}`,
        anchor: `crm-task-${key}-`,
      };
  }
  return {
    key,
    label: name ? `${word} ${key} · ${name}` : `${word} ${key}`,
    path: `${path}/${encodeURIComponent(key)}`,
  };
};

const customer = (code: string, join = "JOIN") => `${join} customers c ON c.code = ${code}`;
const supplier = (code: string) => `JOIN suppliers s ON s.code = ${code}`;

/** Where the rows of each kind are, as SQL: `NameRow`'s columns and what they come from. */
const SOURCES: Readonly<
  Record<
    CommentKind,
    { readonly key: string; readonly name: string; readonly on?: string; readonly from: string }
  >
> = {
  customer: { key: "code", name: "name", from: "customers" },
  supplier: { key: "code", name: "name", from: "suppliers" },
  spec: {
    key: "i.item_no",
    name: "c.name",
    from: `specs i ${customer("i.customer_code", "LEFT JOIN")}`,
  },
  quote: {
    key: "q.quote_no",
    name: "c.name",
    from: `quotes q ${customer("q.customer_code", "LEFT JOIN")}`,
  },
  salesOrder: {
    key: "o.order_no",
    name: "c.name",
    from: `sales_orders o ${customer("o.customer_code")}`,
  },
  job: {
    key: "w.wo_no",
    name: "c.name",
    from: `works_orders w
      LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
      LEFT JOIN sales_orders o ON o.order_no = l.order_no
      ${customer("o.customer_code", "LEFT JOIN")}`,
  },
  purchaseOrder: {
    key: "p.po_no",
    name: "s.name",
    from: `purchase_orders p ${supplier("p.supplier_code")}`,
  },
  despatch: {
    key: "d.despatch_no",
    name: "c.name",
    from: `despatch_notes d ${customer("d.customer_code")}`,
  },
  invoice: {
    key: "i.invoice_no",
    name: "c.name",
    from: `invoices i ${customer("i.customer_code")}`,
  },
  trip: {
    key: "trip_no",
    name: "trip_date::text",
    on: "CASE kind WHEN 'delivery' THEN trip_date::text END",
    from: "trips",
  },
  supplierInvoice: {
    key: "i.id",
    name: "i.invoice_no || ' · ' || s.name",
    from: `purchase_invoices i ${supplier("i.supplier_code")}`,
  },
  goodsReceipt: {
    key: "g.grn_no",
    name: "s.name",
    from: `goods_receipts g
      JOIN purchase_orders p ON p.po_no = g.po_no ${supplier("p.supplier_code")}`,
  },
  supplierReturn: {
    key: "r.id",
    name: "s.name",
    on: "g.grn_no::text",
    from: `supplier_returns r
      JOIN goods_receipt_lines gl ON gl.id = r.grn_line_id
      JOIN goods_receipts g ON g.grn_no = gl.grn_no
      JOIN purchase_orders p ON p.po_no = g.po_no ${supplier("p.supplier_code")}`,
  },
  customerReturn: {
    key: "r.id",
    name: "c.name",
    from: `customer_returns r ${customer("r.customer_code")}`,
  },
  crmTask: { key: "t.id", name: "c.name", from: `crm_tasks t ${customer("t.customer_code")}` },
  complaint: { key: "k.id", name: "c.name", from: `complaints k ${customer("k.customer_code")}` },
  quoteRequest: {
    key: "r.id",
    name: "coalesce(c.name, r.company)",
    from: `quote_requests r ${customer("r.customer_code", "LEFT JOIN")}`,
  },
  designRequest: { key: "id", name: "title", from: "design_requests" },
};

/**
 * The records of `kind` that `keys` name, by key as `recordKey` writes it. Keys that name no
 * record are left out.
 */
export const findRecords = (
  sql: SqlClient.SqlClient,
  kind: CommentKind,
  keys: ReadonlyArray<string>,
): Effect.Effect<ReadonlyMap<string, RecordRef>> =>
  Effect.gen(function* () {
    const wanted = [...new Set(keys.map((k) => recordKey(kind, k)).filter((k) => k !== null))];
    if (wanted.length === 0) return new Map();
    const { key, name, on, from } = SOURCES[kind];
    const rows = yield* sql`
      SELECT ${sql.literal(`${key}::text AS key, ${name} AS name${on ? `, ${on} AS "on"` : ""} FROM ${from}`)}
      WHERE ${sql.literal(key)} IN ${sql.in(NUMBERED.has(kind) ? wanted.map(Number) : wanted)}
    `.pipe(readNames);
    return new Map(rows.map((row) => [row.key, refOf(kind, row)]));
  });
