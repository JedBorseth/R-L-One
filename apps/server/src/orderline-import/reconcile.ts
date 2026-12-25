/**
 * After a load, compare what RL One now holds with OrderlineBOX's own reports in the
 * snapshot: open order lines and their value, open purchase orders and their value, stock
 * per part, invoices awaiting print, and how many of each record the snapshot read.
 *
 * Only the snapshot's own documents are counted on the RL One side, so the comparison
 * holds on a database that already had other records.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  accountCode,
  boardPartNo,
  int,
  num,
  ORDERLINE_PART_NO,
  parseBoardPartNo,
  text,
} from "./mapping.ts";
import { currentCode, type Run } from "./Run.ts";
import {
  AccountOrderRow,
  AccountPoRow,
  historyRows,
  InvoiceListRow,
  listRows,
  OutstandingOrderRow,
  OutstandingPoRow,
  reportRows,
  StockRow,
} from "./Snapshot.ts";

export interface Reconciliation {
  readonly label: string;
  /** OrderlineBOX's figure, or null when the snapshot lacks the report it comes from. */
  readonly orderline: number | null;
  readonly rlOne: number;
  readonly differences: number;
  readonly examples: ReadonlyArray<string>;
}

const EXAMPLES = 12;

const check = (
  label: string,
  orderline: number | null,
  rlOne: number,
  differences: ReadonlyArray<string>,
): Reconciliation => ({
  label,
  orderline,
  rlOne,
  differences: differences.length,
  examples: differences.slice(0, EXAMPLES),
});

const round2 = (n: number) => Math.round(n * 100) / 100;
const sum = (values: Iterable<number>) => {
  let total = 0;
  for (const v of values) total += v;
  return round2(total);
};

const decodeRows = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  Schema.decodeUnknownEffect(Schema.Array(schema));

const OpenLine = Schema.Struct({
  key: Schema.String,
  qty: Schema.Number,
  value: Schema.Number,
});
const Numbers = Schema.Struct({ n: Schema.String });

/**
 * A part to compare by: a board sheet by grade and size (OrderlineBOX writes one sheet as
 * "ECT 32 B-19.3750 x72.0000" or "ECT 32 B -0310x1152"), anything else by its number.
 */
const partKey = (raw: string) => {
  const board = /^\d+\.\d+$/.test(raw) ? null : parseBoardPartNo(raw);
  return board ? boardPartNo(board.grade, board.deckle16, board.chop16) : raw;
};

export const reconcile = Effect.fn("OrderlineImport.reconcile")(function* (run: Run) {
  const sql = run.sql;
  const snap = run.snapshot;
  const out: Array<Reconciliation> = [];

  const orderNos = snap.salesOrders
    .map(({ data }) => int(data.sales_order))
    .filter((n): n is number => n !== null);
  const poNos = snap.purchaseOrders
    .map(({ data }) => int(data.purchase_order))
    .filter((n): n is number => n !== null);
  const invoiceNos = snap.invoices
    .map(({ data }) => int(data.invoice.invoice_no))
    .filter((n): n is number => n !== null);

  /** Which of `keys` RL One holds, from a query returning them as text `n`. */
  const present = (query: Effect.Effect<ReadonlyArray<unknown>, unknown>) =>
    query.pipe(
      Effect.flatMap(decodeRows(Numbers)),
      Effect.map((rows) => new Set(rows.map((r) => r.n))),
      Effect.orDie,
    );

  // ---- records read against records held ------------------------------------------------
  const counted = (label: string, keys: ReadonlyArray<string>, held: ReadonlySet<string>) =>
    check(
      label,
      keys.length,
      keys.filter((k) => held.has(k)).length,
      keys.filter((k) => !held.has(k)).map((k) => `${k} not in RL One`),
    );

  // An account renamed in RL One is held under its new code.
  const customerNow = (c: string) => currentCode(run, "customer", accountCode(c) ?? c);
  const supplierNow = (c: string) => currentCode(run, "supplier", c);
  const accounts = [...snap.customers, ...snap.prospects].map(({ data }) => text(data.code));
  const accountsHeld = yield* present(sql`
    SELECT code AS n FROM customers WHERE code IN ${sql.in(accounts.map(customerNow))}`);
  out.push(
    check(
      "Customers and prospects",
      accounts.length,
      accounts.filter((c) => accountsHeld.has(customerNow(c))).length,
      accounts.filter((c) => !accountsHeld.has(customerNow(c))).map((c) => `${c} not in RL One`),
    ),
  );
  const suppliers = snap.suppliers.map(({ data }) => text(data.code));
  const suppliersHeld = yield* present(
    sql`SELECT code AS n FROM suppliers WHERE code IN ${sql.in(suppliers.map(supplierNow))}`,
  );
  out.push(
    counted(
      "Suppliers",
      suppliers,
      new Set(suppliers.filter((c) => suppliersHeld.has(supplierNow(c)))),
    ),
  );
  const specs = snap.specs.map(({ data }) => text(data.spec.spec_ref));
  out.push(
    counted(
      "Specs",
      specs,
      yield* present(
        sql`SELECT spec_no::text AS n FROM specs WHERE spec_no::text IN ${sql.in(specs)}`,
      ),
    ),
  );
  out.push(
    counted(
      "Sales orders",
      orderNos.map(String),
      yield* present(
        sql`SELECT order_no::text AS n FROM sales_orders WHERE order_no IN ${sql.in(orderNos)}`,
      ),
    ),
  );
  const orderLines = snap.salesOrders.flatMap(({ data }) =>
    (data.lines ?? []).map((l) => `${int(data.sales_order)}/${l.line}`),
  );
  out.push(
    counted(
      "Sales order lines",
      orderLines,
      yield* present(sql`
        SELECT order_no || '/' || line_no AS n FROM sales_order_lines
        WHERE order_no IN ${sql.in(orderNos)}`),
    ),
  );
  // A job record per order line that has one; OrderlineBOX may no longer hold its works order.
  const jobs = snap.jobs.map(({ data }) => ({
    line: `${text(data.sales_order)}/${data.line}`,
    wo: data.job ? text(data.job.works_order) : null,
  }));
  const jobsHeld = yield* present(sql`
    SELECT wo_no::text AS n FROM works_orders
    WHERE wo_no::text IN ${sql.in(jobs.flatMap((j) => (j.wo ? [j.wo] : [])))}`);
  out.push(
    check(
      "Jobs (order lines with a job record)",
      jobs.length,
      jobs.filter((j) => j.wo !== null && jobsHeld.has(j.wo)).length,
      jobs
        .filter((j) => j.wo === null || !jobsHeld.has(j.wo))
        .map((j) =>
          j.wo === null
            ? `${j.line}: OrderlineBOX has no works order for it`
            : `${j.line}: job ${j.wo} not in RL One`,
        ),
    ),
  );
  out.push(
    counted(
      "Purchase orders",
      poNos.map(String),
      yield* present(
        sql`SELECT po_no::text AS n FROM purchase_orders WHERE po_no IN ${sql.in(poNos)}`,
      ),
    ),
  );
  const notes = [
    ...new Set(
      snap.despatches.flatMap(({ data }) =>
        (data.despatches ?? []).flatMap((x) =>
          num(x.quantity) > 0 ? [text(x.despatch_note)] : [],
        ),
      ),
    ),
  ];
  out.push(
    counted(
      "BOLs",
      notes,
      yield* present(
        sql`SELECT despatch_no::text AS n FROM despatch_notes WHERE despatch_no::text IN ${sql.in(notes)}`,
      ),
    ),
  );
  const despatchLines = snap.despatches.flatMap(({ data }) =>
    (data.despatches ?? []).flatMap((x) =>
      num(x.quantity) > 0 ? [`${text(x.despatch_note)}/${int(data.sales_order)}/${data.line}`] : [],
    ),
  );
  out.push(
    counted(
      "BOL lines (BOL, order line)",
      despatchLines,
      yield* present(sql`
        SELECT d.despatch_no || '/' || l.order_no || '/' || l.line_no AS n
        FROM despatch_lines d JOIN sales_order_lines l ON l.id = d.sales_order_line_id
        WHERE d.despatch_no::text IN ${sql.in(notes)}`),
    ),
  );
  out.push(
    counted(
      "Invoices",
      invoiceNos.map(String),
      yield* present(
        sql`SELECT invoice_no::text AS n FROM invoices WHERE invoice_no IN ${sql.in(invoiceNos)}`,
      ),
    ),
  );

  // ---- account history: documents named there that the snapshot lacks -------------------
  const ordersRead = new Set(orderNos);
  const namedOrders = [
    ...new Set(
      historyRows(snap, "orders-by-customer", AccountOrderRow)
        .map((r) => int(r.sales_order))
        .filter((n): n is number => n !== null && n > 0),
    ),
  ];
  if (snap.accountHistory.size > 0)
    out.push(
      check(
        "Orders in customers' order history",
        namedOrders.length,
        namedOrders.filter((n) => ordersRead.has(n)).length,
        namedOrders.filter((n) => !ordersRead.has(n)).map((n) => `order ${n} not read`),
      ),
    );
  const posRead = new Set(poNos);
  const namedPos = [
    ...new Set(
      historyRows(snap, "purchase-orders-by-supplier", AccountPoRow)
        .map((r) => int(r.purchase_order))
        .filter((n): n is number => n !== null && n > 0),
    ),
  ];
  if (snap.accountHistory.size > 0)
    out.push(
      check(
        "POs in suppliers' PO history",
        namedPos.length,
        namedPos.filter((n) => posRead.has(n)).length,
        namedPos.filter((n) => !posRead.has(n)).map((n) => `PO ${n} not read`),
      ),
    );

  const linePos = new Map<number, Set<string>>();
  for (const r of historyRows(snap, "orders-by-customer", AccountOrderRow)) {
    const po = int(r.purchase_order);
    if (po === null || po <= 0) continue;
    const lines = linePos.get(po) ?? new Set<string>();
    lines.add(text(r.order_item));
    linePos.set(po, lines);
  }
  if (snap.accountHistory.size > 0)
    out.push(
      check(
        "POs named on order lines",
        linePos.size,
        [...linePos.keys()].filter((n) => posRead.has(n)).length,
        [...linePos.entries()]
          .filter(([n]) => !posRead.has(n))
          .sort(([a], [b]) => a - b)
          .map(([n, lines]) => `PO ${n} not read (named on ${[...lines].join(", ")})`),
      ),
    );

  // ---- open order lines ----------------------------------------------------------------
  const outstanding = snap.otherReports.has("outstanding-orders-by-customer")
    ? reportRows(snap, "outstanding-orders-by-customer", OutstandingOrderRow)
    : null;
  const openLines = yield* sql`
    SELECT l.order_no || '/' || l.line_no AS key,
           (l.quantity - l.despatched_qty)::float8 AS qty,
           ((l.quantity - l.despatched_qty) * l.price
             / coalesce(nullif((u.attributes ->> 'perValue')::numeric, 0), 1))::float8 AS value
    FROM sales_order_lines l
    LEFT JOIN reference_codes u ON u.kind = 'unit' AND u.code = l.price_unit_code
    WHERE l.status = 'open' AND l.order_no IN ${sql.in(orderNos)}
  `.pipe(Effect.flatMap(decodeRows(OpenLine)), Effect.orDie);
  const ours = new Map(openLines.map((l) => [l.key, l]));
  const theirs = new Map<string, { qty: number; value: number }>();
  for (const r of outstanding ?? []) {
    const order = int(r.order);
    const line = int(r.item);
    if (order === null || line === null || num(r.quantity) <= 0) continue;
    theirs.set(`${order}/${line}`, { qty: num(r.quantity), value: num(r.value) });
  }
  const lineDiffs: Array<string> = [];
  const valueDiffs: Array<string> = [];
  if (outstanding !== null)
    for (const key of [...new Set([...ours.keys(), ...theirs.keys()])].sort()) {
      const a = theirs.get(key);
      const b = ours.get(key);
      if (!a) lineDiffs.push(`${key}: open in RL One (${b!.qty}), closed in OrderlineBOX`);
      else if (!b) lineDiffs.push(`${key}: open in OrderlineBOX (${a.qty}), not in RL One`);
      else if (Math.abs(a.qty - b.qty) > 0.001)
        lineDiffs.push(`${key}: ${a.qty} outstanding in OrderlineBOX, ${b.qty} in RL One`);
      const va = a?.value ?? 0;
      const vb = b?.value ?? 0;
      if (Math.abs(va - vb) > 0.01)
        valueDiffs.push(`${key}: ${round2(va)} in OrderlineBOX, ${round2(vb)} in RL One`);
    }
  out.push(
    check("Open order lines", outstanding === null ? null : theirs.size, ours.size, lineDiffs),
  );
  out.push(
    check(
      "Open order value",
      outstanding === null ? null : sum([...theirs.values()].map((v) => v.value)),
      sum(openLines.map((l) => l.value)),
      valueDiffs,
    ),
  );

  // ---- open purchase orders ------------------------------------------------------------
  const outstandingPos = snap.otherReports.has("outstanding-purchase-orders")
    ? reportRows(snap, "outstanding-purchase-orders", OutstandingPoRow)
    : null;
  const openPoLines = yield* sql`
    SELECT l.po_no::text AS key,
           (l.quantity - l.received_qty)::float8 AS qty,
           (CASE WHEN l.price_basis = 'per_msf'
                 THEN (l.quantity - l.received_qty) * l.sheet_ft2 / 1000 * l.price
                 WHEN l.price_basis = 'per_ton'
                 THEN (l.quantity - l.received_qty) / 2000 * l.price
                 ELSE (l.quantity - l.received_qty) * l.price END)::float8 AS value
    FROM purchase_order_lines l JOIN purchase_orders p USING (po_no)
    WHERE p.status = 'open' AND l.status IN ('open', 'part_received')
      AND l.po_no IN ${sql.in(poNos)}
  `.pipe(Effect.flatMap(decodeRows(OpenLine)), Effect.orDie);
  const ourPos = new Map<string, { qty: number; value: number }>();
  for (const l of openPoLines) {
    const t = ourPos.get(l.key) ?? { qty: 0, value: 0 };
    ourPos.set(l.key, { qty: t.qty + l.qty, value: t.value + l.value });
  }
  // The report prints each price cut to the cent (2.8448 shows as "2.84/EAC"): allow a
  // cent a unit.
  const theirPos = new Map<string, { qty: number; value: number }>();
  for (const r of outstandingPos ?? []) {
    const po = int(r.p_order);
    const qty = num(r.out_qty);
    if (po === null || qty <= 0) continue;
    const price = num(text(r.price_per).split("/")[0]);
    const t = theirPos.get(String(po)) ?? { qty: 0, value: 0 };
    theirPos.set(String(po), { qty: t.qty + qty, value: t.value + qty * price });
  }
  const poDiffs: Array<string> = [];
  const poValueDiffs: Array<string> = [];
  if (outstandingPos !== null)
    for (const key of [...new Set([...ourPos.keys(), ...theirPos.keys()])].sort()) {
      const a = theirPos.get(key);
      const b = ourPos.get(key);
      if (!a) poDiffs.push(`PO ${key}: open in RL One (${b!.qty}), not in OrderlineBOX's list`);
      else if (!b) poDiffs.push(`PO ${key}: open in OrderlineBOX (${a.qty}), not in RL One`);
      else if (Math.abs(a.qty - b.qty) > 0.001)
        poDiffs.push(`PO ${key}: ${a.qty} outstanding in OrderlineBOX, ${b.qty} in RL One`);
      const va = a?.value ?? 0;
      const vb = b?.value ?? 0;
      if (Math.abs(va - vb) > 0.01 * (a?.qty ?? b?.qty ?? 0) + 0.01)
        poValueDiffs.push(`PO ${key}: ${round2(va)} in OrderlineBOX, ${round2(vb)} in RL One`);
    }
  out.push(
    check(
      "Open purchase orders",
      outstandingPos === null ? null : theirPos.size,
      ourPos.size,
      poDiffs,
    ),
  );
  out.push(
    check(
      "Open purchase order value",
      outstandingPos === null ? null : sum([...theirPos.values()].map((v) => v.value)),
      sum([...ourPos.values()].map((v) => v.value)),
      poValueDiffs,
    ),
  );

  // ---- stock per part ------------------------------------------------------------------
  const stockList = snap.lists.has("stock") ? listRows(snap, "stock", StockRow) : null;
  const theirStock = new Map<string, number>();
  for (const r of stockList ?? []) {
    const partNo = partKey(text(r.part_no));
    if (partNo) theirStock.set(partNo, (theirStock.get(partNo) ?? 0) + num(r.stock));
  }
  const stockParts = [
    ...new Set([
      ...theirStock.keys(),
      ...[...snap.stock, ...snap.stockHistory].map(({ data }) => partKey(data.part_no)),
    ]),
  ];
  const wanted = new Set(stockParts);
  const ourStock = new Map<string, number>();
  for (const r of yield* sql`
    SELECT ${sql.literal(ORDERLINE_PART_NO)} AS key, coalesce(sum(p.quantity), 0)::float8 AS qty,
           0::float8 AS value
    FROM parts t JOIN pallets p ON p.part_id = t.id
    LEFT JOIN spec_versions v ON v.id = t.spec_version_id LEFT JOIN specs s ON s.id = v.spec_id
    GROUP BY 1
  `.pipe(Effect.flatMap(decodeRows(OpenLine)), Effect.orDie)) {
    const key = partKey(r.key);
    if (wanted.has(key)) ourStock.set(key, (ourStock.get(key) ?? 0) + r.qty);
  }
  const stockDiffs: Array<string> = [];
  if (stockList !== null)
    for (const part of stockParts.sort()) {
      const a = theirStock.get(part) ?? 0;
      const b = ourStock.get(part) ?? 0;
      if (Math.abs(a - b) > 0.001) stockDiffs.push(`${part}: ${a} in OrderlineBOX, ${b} in RL One`);
    }
  out.push(
    check(
      "Stock (units, all parts)",
      stockList === null ? null : sum(theirStock.values()),
      sum(ourStock.values()),
      stockDiffs,
    ),
  );

  // ---- invoices awaiting print ---------------------------------------------------------
  const awaiting = snap.lists.has("invoices-awaiting-printing")
    ? listRows(snap, "invoices-awaiting-printing", InvoiceListRow).map((r) => text(r.invoice_no))
    : null;
  const pending = yield* present(sql`
    SELECT invoice_no::text AS n FROM invoices
    WHERE status = 'pending' AND invoice_no IN ${sql.in(invoiceNos)}`);
  const theirAwaiting = new Set(awaiting ?? []);
  out.push(
    check(
      "Invoices awaiting print",
      awaiting === null ? null : theirAwaiting.size,
      pending.size,
      awaiting === null
        ? []
        : [
            ...[...theirAwaiting]
              .filter((n) => !pending.has(n))
              .map((n) => `${n}: not pending in RL One`),
            ...[...pending]
              .filter((n) => !theirAwaiting.has(n))
              .map((n) => `${n}: pending in RL One only`),
          ],
    ),
  );

  return out;
});
