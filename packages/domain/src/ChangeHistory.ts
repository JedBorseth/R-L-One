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
  "designRequest",
  "supplierRequest",
  "priceIncrease",
] as const;
export const HistoryKind = Schema.Literals(HISTORY_KINDS);
export type HistoryKind = typeof HistoryKind.Type;

/** What reading each kind's history needs: the same as opening the record. */
export const HISTORY_KIND_PERMISSIONS: { readonly [Kind in HistoryKind]: Permission } = {
  customer: "sales.view",
  supplier: "purchasing.view",
  spec: "estimating.view",
  quote: "quotes.view",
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
  tooling: "tooling.view",
  quoteRequest: "sales.view",
  designRequest: "designs.view",
  supplierRequest: "purchasing.view",
  priceIncrease: "prices.view",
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
  designRequest: "design_requests",
  supplierRequest: "supplier_requests",
  priceIncrease: "price_increases",
};

/**
 * Setup screens and shared boards whose History lists every change to what they set, removed
 * rows included: there is no one record to open it from. Each needs what its screen does.
 */
export const HISTORY_AREAS = [
  "codes",
  "company",
  "provinceTax",
  "sequences",
  "flutes",
  "styles",
  "itemFlags",
  "boardGrades",
  "rollGrades",
  "sheetLimits",
  "quotingRates",
  "machines",
  "dieTypes",
  "transport",
  "freight",
  "calendar",
  "boardPrices",
  "users",
  "crew",
  "dailyTasks",
  "deliveryBoard",
  "priceIncreases",
  "accounting",
] as const;
export const HistoryArea = Schema.Literals(HISTORY_AREAS);
export type HistoryArea = typeof HistoryArea.Type;

/** Each area's tables, and what reading their history needs: the same as opening the screen. */
export const HISTORY_AREA_TABLES: {
  readonly [Area in HistoryArea]: {
    readonly permission: Permission;
    readonly tables: ReadonlyArray<string>;
  };
} = {
  codes: {
    permission: "setup.view",
    tables: [
      "reference_codes",
      "outside_process_contracts",
      "operator_accounts",
      "income_account_rules",
      "item_accounts",
    ],
  },
  company: { permission: "setup.view", tables: ["company_settings"] },
  provinceTax: { permission: "setup.view", tables: ["province_tax_codes"] },
  sequences: { permission: "setup.view", tables: ["number_sequences", "system_parameters"] },
  flutes: { permission: "setup.view", tables: ["flutes"] },
  styles: { permission: "setup.view", tables: ["styles", "style_components", "style_route_ops"] },
  itemFlags: { permission: "setup.view", tables: ["item_flags", "item_type_flags"] },
  boardGrades: { permission: "setup.view", tables: ["materials", "board_supplier_rules"] },
  rollGrades: {
    permission: "setup.view",
    tables: ["roll_grades", "roll_grade_widths", "roll_supplier_rules"],
  },
  sheetLimits: {
    permission: "setup.view",
    tables: ["supplier_sheet_limits", "sheet_size_settings"],
  },
  quotingRates: {
    permission: "setup.view",
    tables: [
      "quoting_rates",
      "quoting_rates_scheduled",
      "quoting_settings",
      "quoting_terms_versions",
    ],
  },
  machines: {
    permission: "setup.view",
    tables: [
      "machines",
      "machine_alternates",
      "floor_problem_machines",
      "floor_problem_recipients",
      "sheet_request_machines",
    ],
  },
  // How long unused tooling is kept is a system parameter, set on the Die types screen.
  dieTypes: { permission: "setup.view", tables: ["die_types", "system_parameters"] },
  transport: { permission: "setup.view", tables: ["trucks", "drivers", "transport_settings"] },
  freight: {
    permission: "setup.view",
    tables: ["freight_settings", "delivery_post_codes", "freight_zones", "freight_zone_rates"],
  },
  calendar: {
    permission: "setup.view",
    tables: ["calendar_days", "working_week_days", "planning_settings"],
  },
  boardPrices: {
    permission: "costs.view",
    tables: ["board_price_books", "board_price_book_scheduled"],
  },
  users: { permission: "users.manage", tables: ["staff_preferences"] },
  crew: { permission: "production.view", tables: ["crew_assignments"] },
  dailyTasks: { permission: "production.view", tables: ["daily_task_sheets"] },
  deliveryBoard: {
    permission: "despatch.view",
    tables: [
      "trips",
      "trip_stops",
      "trip_order_lines",
      "trip_pickups",
      "delivery_board_places",
      "delivery_board_appointments",
      "delivery_board_card_tags",
      "delivery_board_notes",
      "delivery_board_tags",
      "delivery_courier_trips",
    ],
  },
  priceIncreases: {
    permission: "prices.view",
    tables: ["price_increases", "price_increase_customers"],
  },
  accounting: {
    permission: "invoicing.view",
    tables: ["accounting_years", "accounting_periods"],
  },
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
   * complaint, quote request, design request or supplier quote request number. A price increase, supplier invoice, CRM task, stock part, die or plate is named by its row id.
   */
  key: Schema.NonEmptyString,
  /** An entry id from `nextBefore`: entries older than it. */
  before: Schema.optionalKey(Schema.Int),
  limit: Schema.optionalKey(
    Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  ),
});
export type ListRecordHistoryInput = typeof ListRecordHistoryInput.Type;

export const ListAreaHistoryInput = Schema.Struct({
  area: HistoryArea,
  before: ListRecordHistoryInput.fields.before,
  limit: ListRecordHistoryInput.fields.limit,
});
export type ListAreaHistoryInput = typeof ListAreaHistoryInput.Type;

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
  /**
   * Every change to what a Setup screen or a shared board sets, newest first, removed rows
   * included. Needs the permission that opens the screen (`HISTORY_AREA_TABLES`).
   */
  Rpc.make("listAreaHistory", {
    payload: ListAreaHistoryInput,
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
  quote_price_approvals: "Price approval for",
  quote_set_parts: "Multi-part quote",
  quote_sets: "Multi-part quote",
  sales_orders: "Order",
  sales_order_lines: "Line",
  sales_order_charges: "Charge",
  sales_order_notes: "Note",
  sales_order_call_offs: "Call-off",
  late_order_steps: "Late line's next step",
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
  purchase_invoice_taxes: "Tax",
  purchase_order_charges: "Charge",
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
  design_requests: "Design request",
  attachments: "File",
  comments: "Comment",
  supplier_requests: "Supplier quote request",
  supplier_request_items: "Item",
  supplier_request_breaks: "Quantity",
  spec_flags: "Flag",
  item_run_notes: "Run note for",
  job_rolls: "Roll",
  job_rack_trim: "Rack trim",
  plate_inks: "Ink for",
  tooling_repairs: "Repair",
  ink_parts: "Ink settings",
  empty_pallet_sizes: "Empty pallet settings for",
  roll_supplier_rules: "Roll rules for",
  board_supplier_rules: "Board rules for",
  supplier_sheet_limits: "Sheet limits for",
  supplier_price_changes: "Price change from",
  delivery_board_places: "Delivery board place of line",
  delivery_board_appointments: "Appointment for line",
  delivery_board_card_tags: "Tag",
  delivery_problem_resolutions: "Delivery problem answer",
  trip_stops: "Stop BOL",
  trip_order_lines: "Order line",
  trip_collections: "PO line",
  trip_collection_pallets: "Pallets",
  trip_pickups: "Collection stop",
  trip_pickup_lines: "PO line to collect",
  machines: "Machine",
  machine_alternates: "Alternate machine",
  floor_problem_machines: "Floor problems on",
  floor_problem_recipients: "Told about",
  sheet_request_machines: "Sheet requests on",
  materials: "Board grade",
  flutes: "Flute",
  styles: "Box style",
  style_components: "Style component",
  style_route_ops: "Style route operation",
  company_settings: "Company settings",
  province_tax_codes: "Tax code for",
  system_parameters: "Lead times and tooling keep time",
  number_sequences: "Next number for",
  reference_codes: "Code",
  outside_process_contracts: "Contract for",
  operator_accounts: "Login of operator",
  income_account_rules: "Accounts for",
  item_accounts: "Own accounts of",
  item_flags: "Item flag",
  item_type_flags: "Flag",
  roll_grades: "Roll grade",
  roll_grade_widths: "Roll width",
  sheet_size_settings: "Sheet size settings",
  quoting_rates: "Quoting rates",
  quoting_rates_scheduled: "Quoting rates to come",
  quoting_terms_versions: "Quote terms version",
  quoting_settings: "Quoting settings",
  die_types: "Die type",
  trucks: "Truck",
  drivers: "Driver",
  transport_settings: "Transport settings",
  freight_settings: "Freight settings",
  delivery_post_codes: "Postal code",
  freight_zones: "Freight zone",
  freight_zone_rates: "Freight zone rate",
  calendar_days: "Calendar day",
  working_week_days: "Working day",
  planning_settings: "Planning settings",
  board_price_books: "Board price book",
  board_price_book_scheduled: "Scheduled board price book",
  staff_preferences: "Preferences of",
  crew_assignments: "Crew:",
  daily_task_sheets: "Daily tasks for",
  delivery_board_notes: "Note",
  delivery_board_tags: "Delivery board tag",
  delivery_courier_trips: "Courier trip",
  price_increases: "Price increase",
  price_increase_customers: "Customer",
  accounting_years: "Accounting year",
  accounting_periods: "Accounting period",
};

export const historyTableLabel = (table: string): string =>
  HISTORY_TABLE_LABELS[table] ?? sentence(table.replace(/s$/, ""));

/** Columns whose names don't read well as words. */
const FIELD_LABELS: Readonly<Record<string, string>> = {
  size_bytes: "Size in bytes",
  body: "Text",
  po_line_id: "PO line",
  qty: "Quantity",
  despatched_qty: "Shipped quantity",
  amendment_reason: "Reason",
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
  pallet_groups: "Pallet breakdown",
  haulier: "Carrier",
  carrier_name: "Usual carrier",
  freight_bill_to: "Bill freight to",
  pro_number: "PRO no.",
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
  customer_return_line_id: "Return line",
  is_remittance: "Remittances",
  stop_order: "Order of stops",
  quote_id: "Quote",
  sent_method: "Sent by",
  replied_on: "Reply came",
  called_at: "Called ahead",
  not_delivered_id: "Not delivered",
  courier_trip_id: "Courier trip",
  call_off_seq: "Call-off",
  lin_ft: "Linear feet",
  used_lin_ft: "Linear feet used",
  week_of: "Week",
  grade_ids: "Board grades",
  default_pct: "Increase %",
  pct: "Increase %",
  value: "Rates",
  starts_at: "From",
  ends_at: "To",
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
