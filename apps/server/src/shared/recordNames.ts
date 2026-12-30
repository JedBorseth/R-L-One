import { type CommentKind, tripLabel } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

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
  "trip",
  "complaint",
  "quoteRequest",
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
  trip: { word: "Trip", plural: "trips", path: "/trips" },
  complaint: { word: "Complaint", plural: "complaints", path: "/complaints" },
  quoteRequest: { word: "Quote request", plural: "quote requests", path: "/quote-requests" },
};

const NameRow = Schema.Struct({ key: Schema.String, name: Schema.NullOr(Schema.String) });
const decodeNames = Schema.decodeUnknownEffect(Schema.Array(NameRow));

const refOf = (kind: CommentKind, key: string, name: string | null): RecordRef => {
  const { word, path } = RECORD_PAGES[kind];
  if (kind === "trip") {
    return {
      key,
      label: `Trip ${tripLabel(Number(key))}${name ? ` · ${name}` : ""}`,
      path: `${path}${name ? `?date=${name}` : ""}`,
      anchor: `trip-${key}-`,
    };
  }
  return {
    key,
    label: name ? `${word} ${key} · ${name}` : `${word} ${key}`,
    path: `${path}/${encodeURIComponent(key)}`,
  };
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
    const codes = sql.in(wanted);
    const numbers = sql.in(wanted.map(Number));
    const select = (): Statement.Statement<object> => {
      switch (kind) {
        case "customer":
          return sql`SELECT code AS key, name FROM customers WHERE code IN ${codes}`;
        case "supplier":
          return sql`SELECT code AS key, name FROM suppliers WHERE code IN ${codes}`;
        case "spec":
          return sql`
            SELECT s.item_no AS key, c.name FROM specs s
            LEFT JOIN customers c ON c.code = s.customer_code WHERE s.item_no IN ${codes}`;
        case "quote":
          return sql`
            SELECT q.quote_no::text AS key, c.name FROM quotes q
            LEFT JOIN customers c ON c.code = q.customer_code WHERE q.quote_no IN ${numbers}`;
        case "salesOrder":
          return sql`
            SELECT o.order_no::text AS key, c.name FROM sales_orders o
            JOIN customers c ON c.code = o.customer_code WHERE o.order_no IN ${numbers}`;
        case "job":
          return sql`
            SELECT w.wo_no::text AS key, c.name FROM works_orders w
            LEFT JOIN sales_order_lines l ON l.id = w.sales_order_line_id
            LEFT JOIN sales_orders o ON o.order_no = l.order_no
            LEFT JOIN customers c ON c.code = o.customer_code
            WHERE w.wo_no IN ${numbers}`;
        case "purchaseOrder":
          return sql`
            SELECT p.po_no::text AS key, s.name FROM purchase_orders p
            JOIN suppliers s ON s.code = p.supplier_code WHERE p.po_no IN ${numbers}`;
        case "despatch":
          return sql`
            SELECT d.despatch_no::text AS key, c.name FROM despatch_notes d
            JOIN customers c ON c.code = d.customer_code WHERE d.despatch_no IN ${numbers}`;
        case "invoice":
          return sql`
            SELECT i.invoice_no::text AS key, c.name FROM invoices i
            JOIN customers c ON c.code = i.customer_code WHERE i.invoice_no IN ${numbers}`;
        case "trip":
          return sql`
            SELECT trip_no::text AS key, trip_date::text AS name FROM trips
            WHERE trip_no IN ${numbers}`;
        case "complaint":
          return sql`
            SELECT k.id::text AS key, c.name FROM complaints k
            JOIN customers c ON c.code = k.customer_code WHERE k.id IN ${numbers}`;
        case "quoteRequest":
          return sql`
            SELECT r.id::text AS key, coalesce(c.name, r.company) AS name FROM quote_requests r
            LEFT JOIN customers c ON c.code = r.customer_code WHERE r.id IN ${numbers}`;
      }
    };
    const rows = yield* select().pipe(Effect.flatMap(decodeNames), Effect.orDie);
    return new Map(rows.map((row) => [row.key, refOf(kind, row.key, row.name)]));
  });
