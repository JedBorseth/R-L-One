/**
 * The snapshot `tools/orderline-export/extract.py` writes: `manifest.json`, then one JSON
 * file per record under a directory per stage, each `{ key, fetched_at, complete, data }`.
 * `data` is what the OrderlineConnector returned. Only the fields the import uses are
 * modelled; others are ignored. Missing or null text reads as "".
 */
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

export const SNAPSHOT_FORMAT = "rl-one-orderline-snapshot";

/** Text that may be missing or null in a snapshot. */
const Str = Schema.optionalKey(Schema.NullOr(Schema.String));
const Num = Schema.optionalKey(Schema.NullOr(Schema.Number));
const Bool = Schema.optionalKey(Schema.NullOr(Schema.Boolean));
const List = <S extends Schema.Top>(item: S) =>
  Schema.optionalKey(Schema.NullOr(Schema.Array(item)));
/** A string or a number (OrderlineBOX numbers are sometimes either). */
const Key = Schema.Union([Schema.String, Schema.Number]);

export const Manifest = Schema.Struct({
  format: Schema.Literal(SNAPSHOT_FORMAT),
  version: Schema.Number,
  created_at: Str,
  updated_at: Str,
  complete: Bool,
  stages: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});
export type Manifest = typeof Manifest.Type;

// ---- reference tables, lists and reports ----------------------------------------------
export const ReferenceRow = Schema.Struct({
  code: Str,
  description: Str,
  initials: Str,
  group: Str,
  per_value: Num,
  margin_from_pct: Num,
  margin_to_pct: Num,
  board_flute: Str,
});
export const ReferenceTable = Schema.Struct({
  table: Schema.String,
  rows: Schema.Array(ReferenceRow),
});

export const ListResult = Schema.Struct({
  rows: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
  truncated: Bool,
});

export const ReportResult = Schema.Struct({
  columns: List(Schema.String),
  rows: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)),
  truncated: Bool,
});

/** A report kept for the archive: CSV rows, or only a PDF (`pdf_base64`, no rows). */
export const ArchivedReport = Schema.Struct({
  rows: List(Schema.Record(Schema.String, Schema.Unknown)),
  truncated: Bool,
});

export const MaterialRow = Schema.Struct({
  material: Str,
  flute: Str,
  description: Str,
  supplier: Str,
});
export const StyleRow = Schema.Struct({
  style: Str,
  flute: Str,
  description: Str,
  flaps_required: Str,
});
export const MachineRow = Schema.Struct({ code: Str, description: Str });
export const SpecListRow = Schema.Struct({ spec_ref: Str, date: Str, customer: Str });
export const StockBoardRow = Schema.Struct({
  part_no: Str,
  material: Str,
  description: Str,
  deckle: Num,
  chop: Num,
  sheet_cost: Num,
  stock: Num,
});
export const StockRow = Schema.Struct({ part_no: Str, kind: Str, stock: Num });
export const CrmTaskTypeRow = Schema.Struct({ task: Str, description: Str });
export const CrmTaskRow = Schema.Struct({
  due_date: Str,
  user: Str,
  customer: Str,
  spec_ref: Str,
  task: Str,
  task_key: Str,
});
export const PoBookRow = Schema.Struct({
  purchase_order: Str,
  kind: Str,
  order_date: Str,
});
export const InvoiceListRow = Schema.Struct({ invoice_no: Str });
/** `orders-by-date`: every order line with its due date, open or closed. */
export const OrderListRow = Schema.Struct({ order_item: Str, due_date: Str });

// ---- account history, report rows used to reconcile ------------------------------------
/** A report cell: text, or a number on screens that type their columns. */
const Val = Schema.optionalKey(Schema.NullOr(Key));
/** `orders-by-customer`: one row per order line, whatever its date. */
export const AccountOrderRow = Schema.Struct({
  sales_order: Val,
  order_item: Val,
  purchase_order: Val,
});
/** `purchase-orders-by-supplier`: one row per PO line, whatever its date. */
export const AccountPoRow = Schema.Struct({ purchase_order: Val, po_item: Val });
/** `outstanding-orders-by-customer`: OrderlineBOX's open order lines and their value. */
export const OutstandingOrderRow = Schema.Struct({
  order: Val,
  item: Val,
  quantity: Val,
  value: Val,
});
/** `outstanding-purchase-orders`: open PO lines; `price_per` is "price/unit". */
export const OutstandingPoRow = Schema.Struct({
  p_order: Val,
  product: Val,
  out_qty: Val,
  price_per: Val,
});
/** `customer-stock-status`: each finished part's minimum stock. */
export const CustomerStockRow = Schema.Struct({ spec_ref: Val, min_stock: Val });

// ---- detail records ---------------------------------------------------------------------
const Contact = Schema.Struct({
  surname: Str,
  forename: Str,
  salutation: Str,
  job_title: Str,
  position: Str,
  phone: Str,
  mobile: Str,
  fax: Str,
  email: Str,
  notes: Str,
  exclude_from_mailshots: Bool,
});
export type SnapshotContact = typeof Contact.Type;

export const Customer = Schema.Struct({
  code: Schema.String,
  name: Str,
  address: List(Schema.String),
  postcode: Str,
  phone: Str,
  fax: Str,
  email: Str,
  rep_code: Str,
  class_code: Str,
  delivery_code: Str,
  delivery_instructions: Str,
  credit_limit: Num,
  credit_status: Str,
  tax_code: Str,
  tax_number: Str,
  email_invoices: Bool,
  inactive: Bool,
  alt_code: Str,
  contacts: List(Contact),
  delivery_addresses: List(
    Schema.Struct({
      number: Schema.Number,
      name: Str,
      address: List(Schema.String),
      postcode: Str,
      phone: Str,
      default: Bool,
      trade_delivery: Bool,
    }),
  ),
});
export type Customer = typeof Customer.Type;

export const Prospect = Schema.Struct({
  code: Schema.String,
  name: Str,
  address: List(Schema.String),
  postcode: Str,
  phone: Str,
  fax: Str,
  email: Str,
  contact_surname: Str,
  contact_forename: Str,
  contact_salutation: Str,
  rep_code: Str,
  area_code: Str,
  sales_coordinator_code: Str,
  delivery_code: Str,
  sector: Str,
  enquiry_source: Str,
  currency: Str,
  tax_code: Str,
});
export type Prospect = typeof Prospect.Type;

export const Supplier = Schema.Struct({
  code: Schema.String,
  name: Str,
  address: List(Schema.String),
  postcode: Str,
  phone: Str,
  fax: Str,
  email: Str,
  currency: Str,
  country: Str,
  tax_code: Str,
  outwork_contractor: Bool,
  contacts: List(Contact),
});
export type Supplier = typeof Supplier.Type;

export const Spec = Schema.Struct({
  spec_ref: Schema.String,
  version: Num,
  customer: Str,
  customer_ref: Str,
  alt_spec_ref: Str,
  status: Str,
  style: Str,
  style_description: Str,
  flute: Str,
  material: Str,
  supplier: Str,
  length: Num,
  width: Num,
  depth: Num,
  closure: Str,
  joint: Str,
  die_cut: Bool,
  die_ref: Str,
  routing: Str,
  quantities: List(Schema.Number),
  price_unit: Str,
  printed: Bool,
  print_method: Str,
  print_ref: Str,
  colours: List(Schema.String),
  pallet: Str,
  pallet_qty: Num,
  bundled: Bool,
  bundle_qty: Num,
  bought_in: Bool,
  blank_width: Num,
  blank_length: Num,
  glue_flap: Num,
  trim_deckle: Num,
  trim_chop: Num,
  number_out_deckle: Num,
  number_out_chop: Num,
  /** Blanks cut from each stock board sheet. */
  blanks_per_sheet: Num,
  /** Parts across the blank's width, and along its length, in inches. [0] when none. */
  scores_first_way: List(Schema.Number),
  scores_second_way: List(Schema.Number),
  stock_board: Str,
  hand_holes: Str,
  labels_per_pallet: Num,
  straps: Num,
  max_height_in: Num,
  overhang: Bool,
  shrinkwrap: Bool,
  base_shroud: Str,
});
export type Spec = typeof Spec.Type;

export const SpecPrices = Schema.Struct({
  prices: List(
    Schema.Struct({
      quantity: Num,
      total_cost_per_1000: Num,
      markup_pct: Num,
      sell_price_each: Num,
    }),
  ),
});

export const SpecNotes = Schema.Struct({
  job_notes: Str,
  special_requirements: Str,
  external_charges_notes: Str,
  external_requirements: Str,
  full_description: Str,
});

export const SpecRecord = Schema.Struct({
  spec: Spec,
  prices: Schema.optionalKey(Schema.NullOr(SpecPrices)),
  notes: Schema.optionalKey(Schema.NullOr(SpecNotes)),
});
export type SpecRecord = typeof SpecRecord.Type;

export const SalesOrder = Schema.Struct({
  sales_order: Key,
  customer: Str,
  order_date: Str,
  customer_order: Str,
  delivery_address_no: Num,
  special_instructions: Str,
  charges: List(Schema.Struct({ description: Str, recurring: Bool, value: Num })),
  lines: List(
    Schema.Struct({
      line: Schema.Number,
      part_no: Str,
      spec_ref: Str,
      description: Str,
      customer_order: Str,
      quantity: Num,
      despatched_qty: Num,
      price: Num,
      price_per: Num,
      unit: Str,
      cost_price: Num,
      due_date: Str,
      routing: Str,
    }),
  ),
});
export type SalesOrder = typeof SalesOrder.Type;

export const Job = Schema.Struct({
  works_order: Key,
  customer: Str,
  spec_ref: Str,
  version: Num,
  status: Str,
  job_sheet_printed: Bool,
  completed: Bool,
  job_notes: Str,
  special_requirements: Str,
  operations: List(
    Schema.Struct({
      sequence: Schema.Number,
      machine: Str,
      operation: Str,
      planned_date: Str,
      planned_qty: Num,
      booked_qty: Num,
      completed: Bool,
    }),
  ),
});
export type Job = typeof Job.Type;

export const JobRecord = Schema.Struct({
  sales_order: Key,
  line: Schema.Number,
  job: Schema.optionalKey(Schema.NullOr(Job)),
});

export const LineDespatches = Schema.Struct({
  sales_order: Key,
  line: Schema.Number,
  line_complete: Bool,
  despatches: List(
    Schema.Struct({
      despatch_note: Key,
      despatch_date: Str,
      quantity: Num,
      narrative: Str,
    }),
  ),
});
export type LineDespatches = typeof LineDespatches.Type;

export const PurchaseOrder = Schema.Struct({
  purchase_order: Key,
  supplier: Str,
  order_date: Str,
  sales_order: Str,
  lines: List(
    Schema.Struct({
      line: Schema.Number,
      part_no: Str,
      description: Str,
      quantity: Num,
      outstanding: Num,
      price: Num,
      price_unit: Str,
      due_date: Str,
      sundry: Bool,
    }),
  ),
  receipts: List(
    Schema.Struct({
      grn_no: Key,
      receipt_date: Str,
      advice_note: Str,
      product: Str,
      quantity: Num,
    }),
  ),
});
export type PurchaseOrder = typeof PurchaseOrder.Type;

export const PartStock = Schema.Struct({
  part_no: Schema.String,
  kind: Schema.Literals(["finished", "board"]),
  description: Str,
  unit_cost: Num,
  pallets: List(
    Schema.Struct({
      pallet_key: Str,
      pallet_type: Str,
      location: Str,
      reference: Str,
      works_order: Str,
      quantity: Num,
    }),
  ),
});
export type PartStock = typeof PartStock.Type;

export const InvoiceRecord = Schema.Struct({
  invoice: Schema.Struct({
    invoice_no: Key,
    credit_note: Bool,
    customer: Str,
    sales_order: Str,
    customer_order: Str,
    invoice_date: Str,
    narrative: Str,
    lines: List(
      Schema.Struct({
        item: Num,
        part_no: Str,
        description: Str,
        quantity: Num,
        price: Num,
        per: Num,
        goods_value: Num,
        tax_value: Num,
      }),
    ),
    goods_total: Num,
    tax_total: Num,
    total: Num,
  }),
  status: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        status: Str,
        delivery_address_no: Num,
        lines: List(
          Schema.Struct({
            item: Num,
            tax_code: Str,
            tax_rate: Num,
            cost_price: Num,
            extra_charge: Bool,
          }),
        ),
      }),
    ),
  ),
});
export type InvoiceRecord = typeof InvoiceRecord.Type;

export const ProductionCalendar = Schema.Struct({
  machine: Schema.String,
  year: Schema.Number,
  days: List(
    Schema.Struct({
      date: Schema.String,
      hours: Num,
      working: Bool,
      marker: Str,
    }),
  ),
});
export type ProductionCalendar = typeof ProductionCalendar.Type;

// ---- reading ---------------------------------------------------------------------------
/**
 * Stages the extractor keeps for the archive that RL One has no table for: delivery and
 * collection trips, quality reports, open production runs and portal requests (`live`),
 * and reports over past years (RL One works its reports out from its own records).
 */
export const ARCHIVE_ONLY_STAGES = ["trips", "quality", "live", "history_reports"] as const;

const Envelope = Schema.Struct({
  key: Schema.String,
  fetched_at: Str,
  complete: Bool,
  data: Schema.Unknown,
});
const decodeEnvelope = Schema.decodeUnknownEffect(Schema.fromJsonString(Envelope));
const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(Manifest));

/** A record as read, with when it was read and whether every part of it was. */
export interface Stored<A> {
  readonly key: string;
  readonly fetchedAt: string;
  readonly complete: boolean;
  readonly data: A;
}

export interface Snapshot {
  readonly dir: string;
  readonly manifest: Manifest;
  readonly reference: ReadonlyArray<Stored<typeof ReferenceTable.Type>>;
  readonly lists: ReadonlyMap<string, typeof ListResult.Type>;
  readonly reports: ReadonlyMap<string, typeof ReportResult.Type>;
  readonly customers: ReadonlyArray<Stored<Customer>>;
  readonly prospects: ReadonlyArray<Stored<Prospect>>;
  readonly suppliers: ReadonlyArray<Stored<Supplier>>;
  readonly specs: ReadonlyArray<Stored<SpecRecord>>;
  readonly salesOrders: ReadonlyArray<Stored<SalesOrder>>;
  readonly jobs: ReadonlyArray<Stored<typeof JobRecord.Type>>;
  readonly despatches: ReadonlyArray<Stored<LineDespatches>>;
  readonly purchaseOrders: ReadonlyArray<Stored<PurchaseOrder>>;
  readonly stock: ReadonlyArray<Stored<PartStock>>;
  readonly invoices: ReadonlyArray<Stored<InvoiceRecord>>;
  readonly calendars: ReadonlyArray<Stored<ProductionCalendar>>;
  /** `account_history` rows by enquiry (`orders-by-customer`, `machine-jobs`, ...). */
  readonly accountHistory: ReadonlyMap<string, ReadonlyArray<Record<string, unknown>>>;
  /** `other_reports`: archive reports, some used to reconcile the load. */
  readonly otherReports: ReadonlyMap<string, typeof ArchivedReport.Type>;
  /** `stock_history`: parts with no stock when the stock list was read. */
  readonly stockHistory: ReadonlyArray<Stored<PartStock>>;
  /** Records of stages RL One has no table for, by stage: read and counted only. */
  readonly archiveOnly: ReadonlyArray<{ readonly stage: string; readonly records: number }>;
  /** Stage directories that are missing (not extracted). */
  readonly missingStages: ReadonlyArray<string>;
  /** Records saved incomplete (part of them failed to read). */
  readonly incomplete: ReadonlyArray<string>;
  /** Record files that are not valid JSON or don't match their schema: skipped. */
  readonly invalid: ReadonlyArray<string>;
}

/** The snapshot could not be read: a file is missing or does not match its schema. */
export class SnapshotError extends Schema.TaggedError<SnapshotError>()("SnapshotError", {
  file: Schema.String,
  message: Schema.String,
}) {}

/** Rows of a list, decoded with `row`; rows that don't match are dropped. */
export const listRows = <S extends Schema.Top & { readonly DecodingServices: never }>(
  snapshot: Snapshot,
  name: string,
  row: S,
): ReadonlyArray<S["Type"]> => decodeRows(snapshot.lists.get(name)?.rows, row);

/** Rows of an archive report (`other_reports`), decoded with `row`. */
export const reportRows = <S extends Schema.Top & { readonly DecodingServices: never }>(
  snapshot: Snapshot,
  name: string,
  row: S,
): ReadonlyArray<S["Type"]> => decodeRows(snapshot.otherReports.get(name)?.rows, row);

/** Rows of one `account_history` enquiry across every account, decoded with `row`. */
export const historyRows = <S extends Schema.Top & { readonly DecodingServices: never }>(
  snapshot: Snapshot,
  enquiry: string,
  row: S,
): ReadonlyArray<S["Type"]> => decodeRows(snapshot.accountHistory.get(enquiry), row);

const decodeRows = <S extends Schema.Top & { readonly DecodingServices: never }>(
  rows: ReadonlyArray<unknown> | null | undefined,
  row: S,
): ReadonlyArray<S["Type"]> => {
  const decode = Schema.decodeUnknownOption(row);
  const out: Array<S["Type"]> = [];
  for (const raw of rows ?? []) {
    const decoded = decode(raw);
    if (decoded._tag === "Some") out.push(decoded.value);
  }
  return out;
};

export const readSnapshot = Effect.fn("OrderlineImport.readSnapshot")(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const incomplete: Array<string> = [];
  const invalid: Array<string> = [];
  const missingStages: Array<string> = [];

  const readText = (file: string) =>
    fs
      .readFileString(file)
      .pipe(
        Effect.mapError(
          (e) => new SnapshotError({ file, message: `cannot read the file: ${e.message}` }),
        ),
      );

  const manifestFile = path.join(dir, "manifest.json");
  const manifest = yield* readText(manifestFile).pipe(
    Effect.flatMap(decodeManifest),
    Effect.mapError((e) =>
      e._tag === "SnapshotError"
        ? e
        : new SnapshotError({ file: manifestFile, message: `not a snapshot manifest: ${e}` }),
    ),
  );

  const stage = <S extends Schema.Top & { readonly DecodingServices: never }>(
    name: string,
    schema: S,
  ) =>
    Effect.gen(function* () {
      const stageDir = path.join(dir, name);
      if (!(yield* fs.exists(stageDir).pipe(Effect.orElseSucceed(() => false)))) {
        // A stage that ran and found nothing writes no directory; one that never ran is
        // not in the manifest either.
        if (manifest.stages?.[name] === undefined) missingStages.push(name);
        return [] as Array<Stored<S["Type"]>>;
      }
      const files = (yield* fs
        .readDirectory(stageDir)
        .pipe(Effect.mapError((e) => new SnapshotError({ file: stageDir, message: e.message }))))
        .filter((f) => f.endsWith(".json"))
        .sort();
      const decodeData = Schema.decodeUnknownEffect(schema);
      const out: Array<Stored<S["Type"]>> = [];
      for (const f of files) {
        const file = path.join(stageDir, f);
        const raw = yield* readText(file);
        // A record that doesn't decode is skipped and reported, not fatal: one odd
        // record must not stop a load of thousands.
        const decoded = yield* decodeEnvelope(raw).pipe(
          Effect.flatMap((envelope) =>
            Effect.map(decodeData(envelope.data), (data) => ({ envelope, data })),
          ),
          Effect.map((ok) => ({ ok }) as const),
          Effect.catch((e) => Effect.succeed({ error: String(e) } as const)),
        );
        if ("error" in decoded) {
          invalid.push(`${name}/${f}: ${decoded.error.replace(/\s+/g, " ").slice(0, 200)}`);
          continue;
        }
        const { envelope, data } = decoded.ok;
        if (envelope.complete === false) incomplete.push(`${name}/${envelope.key}`);
        out.push({
          key: envelope.key,
          fetchedAt: envelope.fetched_at ?? "",
          complete: envelope.complete !== false,
          data,
        });
      }
      return out;
    });

  const lists = new Map<string, typeof ListResult.Type>();
  for (const r of yield* stage("lists", ListResult)) lists.set(r.key, r.data);
  const reports = new Map<string, typeof ReportResult.Type>();
  for (const r of yield* stage("reports", ReportResult)) reports.set(r.key, r.data);
  const otherReports = new Map<string, typeof ArchivedReport.Type>();
  for (const r of yield* stage("other_reports", ArchivedReport)) otherReports.set(r.key, r.data);
  // Keys are `<enquiry>_<account>`: rows of one enquiry are read together.
  const accountHistory = new Map<string, Array<Record<string, unknown>>>();
  for (const r of yield* stage("account_history", ArchivedReport)) {
    const enquiry = r.key.split("_", 1)[0]!;
    const rows = accountHistory.get(enquiry) ?? [];
    rows.push(...(r.data.rows ?? []));
    accountHistory.set(enquiry, rows);
  }
  const archiveOnly: Array<{ stage: string; records: number }> = [];
  for (const name of ARCHIVE_ONLY_STAGES)
    archiveOnly.push({ stage: name, records: (yield* stage(name, Schema.Unknown)).length });

  return {
    dir,
    manifest,
    reference: yield* stage("reference", ReferenceTable),
    lists,
    reports,
    customers: yield* stage("customers", Customer),
    prospects: yield* stage("prospects", Prospect),
    suppliers: yield* stage("suppliers", Supplier),
    specs: yield* stage("specs", SpecRecord),
    salesOrders: yield* stage("sales_orders", SalesOrder),
    jobs: yield* stage("jobs", JobRecord),
    despatches: yield* stage("despatches", LineDespatches),
    purchaseOrders: yield* stage("purchase_orders", PurchaseOrder),
    stock: yield* stage("stock", PartStock),
    invoices: yield* stage("invoices", InvoiceRecord),
    calendars: yield* stage("calendars", ProductionCalendar),
    accountHistory,
    otherReports,
    stockHistory: yield* stage("stock_history", PartStock),
    archiveOnly,
    missingStages,
    incomplete,
    invalid,
  } satisfies Snapshot as Snapshot;
});
