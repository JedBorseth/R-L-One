/**
 * Documents, with OrderlineBOX's own numbers, dates, statuses and prices: sales orders,
 * jobs, purchase orders and goods-in, stock pallets, despatches, invoices and CRM tasks.
 */
import { businessDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { asPieceUnit } from "../sales/priceUnits.ts";
import { deliveryAddressId, ensureCustomer } from "./accounts.ts";
import {
  int,
  invoiceStatus,
  isoDate,
  noteText,
  num,
  PSEUDO_MACHINES,
  parseBoardPartNo,
  referenceCode,
  text,
  unitForPer,
} from "./mapping.ts";
import { ensureCode, ensureMachine, ensureSupplier, outsideProcessOf } from "./master.ts";
import {
  count,
  decodeIdRows,
  decodeIds,
  decodeInserted,
  fetchedAt,
  IMPORT_USER,
  keyOf,
  ownership,
  type Run,
  record,
  remember,
  warn,
} from "./Run.ts";
import {
  CrmTaskRow,
  CrmTaskTypeRow,
  InvoiceListRow,
  listRows,
  OrderListRow,
  PoBookRow,
  type SalesOrder,
} from "./Snapshot.ts";
import { ensureBoardPart, ensurePart } from "./specs.ts";

const today = () => businessDate();

const decodeCurrency = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ currency_code: Schema.String })),
);
/** An account's currency, which its documents are in. */
const currencyOf = (run: Run, table: "customers" | "suppliers", code: string) =>
  run.sql`SELECT currency_code FROM ${run.sql(table)} WHERE code = ${code}`.pipe(
    Effect.flatMap((rows) => decodeCurrency(rows).pipe(Effect.orDie)),
    Effect.map((rows) => rows[0]?.currency_code ?? "CAD"),
  );

const decodeLines = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      key: Schema.String,
      id: Schema.Int,
      part_id: Schema.Int,
      quantity: Schema.Number,
    }),
  ),
);
const decodeNumbers = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Number })));

const numbers = (run: Run, query: string) =>
  run.sql.unsafe(query).pipe(
    Effect.flatMap(decodeNumbers),
    Effect.map((rows) => new Set(rows.map((r) => r.n))),
    Effect.orDie,
  );

export const loadDocumentIds = (run: Run) =>
  Effect.gen(function* () {
    for (const n of yield* numbers(run, "SELECT order_no::float8 AS n FROM sales_orders"))
      run.ids.salesOrders.add(n);
    for (const n of yield* numbers(run, "SELECT wo_no::float8 AS n FROM works_orders"))
      run.ids.worksOrders.add(n);
    for (const n of yield* numbers(run, "SELECT despatch_no::float8 AS n FROM despatch_notes"))
      run.ids.despatches.add(n);
    const lines = yield* run.sql`
      SELECT order_no || '/' || line_no AS key, id, part_id, quantity::float8 AS quantity
      FROM sales_order_lines
    `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
    for (const l of lines)
      run.ids.salesLines.set(l.key, { id: l.id, partId: l.part_id, quantity: l.quantity });
  });

/** Jobs found for order lines, by "order/line". */
const jobsByLine = (run: Run) => {
  const out = new Map<string, NonNullable<(typeof run.snapshot.jobs)[number]["data"]["job"]>>();
  for (const { data } of run.snapshot.jobs) {
    if (data.job) out.set(`${text(data.sales_order)}/${data.line}`, data.job);
  }
  return out;
};

const lineStatus = (quantity: number, despatched: number, closed: boolean) =>
  closed || despatched >= quantity ? "complete" : "open";

/** Each order line's due date from `orders-by-date`, by "order/line". */
const listedDueDates = (run: Run) => {
  const out = new Map<string, string>();
  for (const row of listRows(run.snapshot, "orders-by-date", OrderListRow)) {
    const [order, line] = text(row.order_item).split("/");
    const due = isoDate(row.due_date);
    if (int(order) !== null && int(line) !== null && due)
      out.set(`${int(order)}/${int(line)}`, due);
  }
  return out;
};

// ---- sales orders ----------------------------------------------------------------------
export const importSalesOrders = Effect.fn("OrderlineImport.salesOrders")(function* (run: Run) {
  const jobs = jobsByLine(run);
  const dueDates = listedDueDates(run);
  const haveJobs = run.snapshot.jobs.length > 0;
  for (const { data: o, fetchedAt: at } of run.snapshot.salesOrders) {
    const orderNo = int(o.sales_order);
    if (orderNo === null) {
      count(run, "sales_orders", "skipped");
      warn(run, "Document numbers RL One cannot hold (not imported)", `order ${o.sales_order}`);
      continue;
    }
    if (
      ownership(run, "sales_order", String(orderNo), run.ids.salesOrders.has(orderNo)) === "foreign"
    ) {
      count(run, "sales_orders", "skipped");
      warn(run, "Already in RL One, not from an import (left as is)", `order ${orderNo}`);
      continue;
    }
    yield* record(
      run,
      "sales_orders",
      String(orderNo),
      importOrder(run, o, orderNo, at, jobs, haveJobs, dueDates),
    );
  }
});

const importOrder = (
  run: Run,
  o: SalesOrder,
  orderNo: number,
  at: string,
  jobs: ReturnType<typeof jobsByLine>,
  haveJobs: boolean,
  dueDates: ReadonlyMap<string, string>,
) =>
  Effect.gen(function* () {
    const customer = yield* ensureCustomer(run, o.customer);
    if (customer === null) {
      count(run, "sales_orders", "skipped");
      warn(run, "Documents with no customer (not imported)", `order ${orderNo}`);
      return;
    }
    const lines = (o.lines ?? []).filter((l) => {
      if (l.line < 1 || l.line > 99 || num(l.quantity) <= 0) {
        warn(run, "Order lines RL One cannot hold (not imported)", `${orderNo}/${l.line}`);
        return false;
      }
      return true;
    });
    // OrderlineBOX's order screen blanks the due date of a line it has closed, including
    // one closed short (part despatched, the rest no longer wanted), while the order list
    // still shows it: such a line is complete, due when the list says.
    const closed = (l: (typeof lines)[number]) =>
      isoDate(l.due_date) === null && dueDates.has(`${orderNo}/${l.line}`);
    const orderDate =
      isoDate(o.order_date) ??
      lines.map((l) => isoDate(l.due_date)).find((d) => d !== null) ??
      at.slice(0, 10);
    const status = lines.every(
      (l) => lineStatus(num(l.quantity), num(l.despatched_qty), closed(l)) === "complete",
    )
      ? "complete"
      : "open";
    const header = {
      customer_code: customer,
      order_date: orderDate,
      customer_po: text(o.customer_order),
      delivery_address_id: deliveryAddressId(run, customer, o.delivery_address_no),
      special_instructions: text(o.special_instructions),
      status: lines.length > 0 ? status : "open",
      updated_at: new Date(),
    };
    const [h] = yield* run.sql`
      INSERT INTO sales_orders ${run.sql.insert({
        order_no: orderNo,
        ...header,
        // OrderlineBOX priced an order in its customer's currency; the rate is not known.
        currency_code: yield* currencyOf(run, "customers", customer),
        created_by: IMPORT_USER.id,
      })}
      ON CONFLICT (order_no) DO UPDATE SET ${run.sql.update(header)}
      RETURNING (xmax = 0) AS inserted
    `.pipe(Effect.flatMap(decodeInserted));
    count(run, "sales_orders", h?.inserted ? "inserted" : "updated");
    run.ids.salesOrders.add(orderNo);
    yield* remember(run, "sales_order", String(orderNo), orderNo);
    for (const l of lines) {
      const partId = yield* ensurePart(run, l.part_no, {
        customer,
        description: text(l.description),
      });
      if (partId === null) {
        count(run, "sales_order_lines", "skipped");
        warn(run, "Order lines without a part (not imported)", `${orderNo}/${l.line}`);
        continue;
      }
      const quantity = num(l.quantity);
      const despatched = num(l.despatched_qty);
      const boughtIn = text(l.routing).toUpperCase() === "BOUGHT IN";
      // OrderlineBOX values a line as quantity / per x price whatever the unit measures, so a
      // line per MSF is one per 1,000 pieces here.
      const unit = yield* asPieceUnit(
        run.sql,
        (yield* ensureCode(run, "unit", text(l.unit) || unitForPer(l.price_per) || "EAC")) ?? "EAC",
      );
      const columns = {
        part_id: partId,
        description: text(l.description),
        order_type: boughtIn
          ? "bought_in"
          : !haveJobs || jobs.has(`${text(o.sales_order)}/${l.line}`)
            ? "sales_and_works"
            : "sales_only",
        quantity,
        price: Math.max(0, num(l.price)),
        price_unit_code: unit,
        cost_price: num(l.cost_price),
        due_on: isoDate(l.due_date) ?? dueDates.get(`${orderNo}/${l.line}`) ?? orderDate,
        customer_po: text(l.customer_order),
        despatched_qty: despatched,
        status: lineStatus(quantity, despatched, closed(l)),
      };
      const [r] = yield* run.sql`
        INSERT INTO sales_order_lines ${run.sql.insert({
          order_no: orderNo,
          line_no: l.line,
          ...columns,
          created_by: IMPORT_USER.id,
        })}
        ON CONFLICT (order_no, line_no) DO UPDATE SET ${run.sql.update(columns)}
        RETURNING id, (xmax = 0) AS inserted
      `.pipe(Effect.flatMap(decodeIdRows));
      count(run, "sales_order_lines", r!.inserted ? "inserted" : "updated");
      run.ids.salesLines.set(`${orderNo}/${l.line}`, { id: r!.id, partId, quantity });
    }
    yield* writeOrderCharges(run, orderNo, o.charges ?? []);
  });

/**
 * An order's extra charges (pallets, dies, plates, delivery), billed by RL One with the
 * order's next despatch. OrderlineBOX clears a one-off charge's value once it is invoiced, so
 * one still holding a value is yet to be billed, and one at 0 has been. A charge RL One has
 * since billed stays billed on a later load.
 */
const writeOrderCharges = (
  run: Run,
  orderNo: number,
  charges: NonNullable<SalesOrder["charges"]>,
) =>
  Effect.gen(function* () {
    for (const [i, c] of charges.entries()) {
      const key = `${orderNo}/${i + 1}`;
      const value = num(c.value);
      const recurring = c.recurring === true;
      const columns = { description: text(c.description) || "Charge", value, recurring };
      const invoiced = !recurring && value === 0;
      const known = keyOf(run, "sales_order_charge", key);
      if (known !== undefined) {
        const updated = yield* run.sql`
          UPDATE sales_order_charges SET ${run.sql.update(columns)},
                 invoiced = invoiced OR ${invoiced}
          WHERE id = ${known} RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
        // Gone: staff have taken it off the order, or replaced it, in RL One.
        count(run, "sales_order_charges", updated.length > 0 ? "updated" : "skipped");
        continue;
      }
      const [r] = yield* run.sql`
        INSERT INTO sales_order_charges
          ${run.sql.insert({ order_no: orderNo, ...columns, invoiced })}
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      yield* remember(run, "sales_order_charge", key, r!.id);
      count(run, "sales_order_charges", "inserted");
    }
  });

// ---- jobs ------------------------------------------------------------------------------
export const importJobs = Effect.fn("OrderlineImport.jobs")(function* (run: Run) {
  for (const { data, fetchedAt: at } of run.snapshot.jobs) {
    const job = data.job;
    if (!job) continue;
    const woNo = int(job.works_order);
    const line = run.ids.salesLines.get(`${int(data.sales_order)}/${data.line}`);
    if (woNo === null || line === undefined) {
      count(run, "works_orders", "skipped");
      warn(run, "Jobs whose order line was not imported", `${text(job.works_order)}`);
      continue;
    }
    if (ownership(run, "works_order", String(woNo), run.ids.worksOrders.has(woNo)) === "foreign") {
      count(run, "works_orders", "skipped");
      warn(run, "Already in RL One, not from an import (left as is)", `job ${woNo}`);
      continue;
    }
    yield* record(
      run,
      "works_orders",
      String(woNo),
      Effect.gen(function* () {
        const ops = (job.operations ?? []).filter(
          (op) => !PSEUDO_MACHINES.has(text(op.machine).toUpperCase()),
        );
        const booked = ops.some((op) => num(op.booked_qty) > 0);
        const done = fetchedAt(at);
        const [due] = yield* run.sql`
          SELECT due_on::text AS due FROM sales_order_lines WHERE id = ${line.id}
        `.pipe(
          Effect.flatMap((rows) =>
            Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ due: Schema.String })))(
              rows,
            ).pipe(Effect.orDie),
          ),
        );
        const columns = {
          sales_order_line_id: line.id,
          part_id: line.partId,
          quantity: line.quantity,
          due_on: due!.due,
          status: job.completed
            ? "complete"
            : booked || job.job_sheet_printed
              ? "in_progress"
              : "open",
          job_sheet_printed_at: job.job_sheet_printed ? done : null,
          completed_at: job.completed ? done : null,
          job_notes: noteText(job.job_notes),
          special_requirements: noteText(job.special_requirements),
        };
        const [r] = yield* run.sql`
          INSERT INTO works_orders ${run.sql.insert({ wo_no: woNo, ...columns, created_by: IMPORT_USER.id })}
          ON CONFLICT (wo_no) DO UPDATE SET ${run.sql.update(columns)}
          RETURNING (xmax = 0) AS inserted
        `.pipe(Effect.flatMap(decodeInserted));
        count(run, "works_orders", r?.inserted ? "inserted" : "updated");
        run.ids.worksOrders.add(woNo);
        yield* remember(run, "works_order", String(woNo), woNo);
        for (const op of ops) {
          const machine = yield* ensureMachine(run, op.machine);
          if (machine === null || op.sequence <= 0) continue;
          const opCode = referenceCode(op.operation);
          const operation =
            opCode && run.ids.referenceCodes.has(`operation_code|${opCode}`) ? opCode : null;
          const outside = outsideProcessOf(run, machine);
          const columns = {
            machine_code: machine,
            outside_process_code: outside,
            operation_code: operation,
            planned_qty: num(op.planned_qty),
            planned_on: outside === null ? isoDate(op.planned_date) : null,
            booked_qty: num(op.booked_qty),
            completed_at: op.completed ? done : null,
          };
          const [o] = yield* run.sql`
            INSERT INTO job_operations ${run.sql.insert({ wo_no: woNo, seq: op.sequence, ...columns })}
            ON CONFLICT (wo_no, seq) DO UPDATE SET ${run.sql.update(columns)}
            RETURNING id, (xmax = 0) AS inserted
          `.pipe(Effect.flatMap(decodeIdRows));
          if (o!.inserted)
            yield* run.sql`
              UPDATE job_operations j SET setup_minutes = m.setup_minutes,
                     run_speed = m.run_speed, operators = m.operators
              FROM machines m WHERE j.id = ${o!.id} AND m.code = j.machine_code
            `;
          count(run, "job_operations", o!.inserted ? "inserted" : "updated");
        }
      }),
    );
  }
});

// ---- purchase orders -------------------------------------------------------------------
const poType = (poNo: number, salesOrder: number | null) => {
  if (poNo >= 70000) return "board";
  if (poNo >= 50000) return "sundry";
  if (poNo >= 40000) return salesOrder ? "back_to_back" : "stocked_product";
  return "sundry";
};
const CATEGORY = {
  board: "raw_material",
  sundry: "sundries",
  stocked_product: "bought_in",
  back_to_back: "bought_in",
} as const;

export const importPurchaseOrders = Effect.fn("OrderlineImport.purchaseOrders")(function* (
  run: Run,
) {
  const existing = yield* numbers(run, "SELECT po_no::float8 AS n FROM purchase_orders");
  const existingGrns = yield* numbers(run, "SELECT grn_no::float8 AS n FROM goods_receipts");
  const book = new Map<string, string>();
  for (const row of listRows(run.snapshot, "po-order-book", PoBookRow))
    if (text(row.kind)) book.set(text(row.purchase_order), text(row.kind));
  for (const { data: po } of run.snapshot.purchaseOrders) {
    const poNo = int(po.purchase_order);
    if (poNo === null) {
      count(run, "purchase_orders", "skipped");
      warn(run, "Document numbers RL One cannot hold (not imported)", `PO ${po.purchase_order}`);
      continue;
    }
    if (ownership(run, "purchase_order", String(poNo), existing.has(poNo)) === "foreign") {
      count(run, "purchase_orders", "skipped");
      warn(run, "Already in RL One, not from an import (left as is)", `PO ${poNo}`);
      continue;
    }
    if (poNo < 40000) warn(run, "Numbers outside RL One's ranges", `PO ${poNo}`);
    yield* record(
      run,
      "purchase_orders",
      String(poNo),
      Effect.gen(function* () {
        const supplier = yield* ensureSupplier(run, po.supplier);
        if (supplier === null) {
          count(run, "purchase_orders", "skipped");
          warn(run, "Documents with no supplier (not imported)", `PO ${poNo}`);
          return;
        }
        const so = int(po.sales_order);
        const salesOrder = so && run.ids.salesOrders.has(so) ? so : null;
        const kind = book.get(text(po.purchase_order));
        const type =
          kind === "board" || kind === "sundry" || kind === "stocked_product"
            ? kind === "stocked_product" && salesOrder
              ? "back_to_back"
              : kind
            : poType(poNo, salesOrder);
        const lines = (po.lines ?? []).filter((l) => l.line > 0 && num(l.quantity) > 0);
        const complete = lines.length > 0 && lines.every((l) => num(l.outstanding) <= 0);
        const header = {
          type,
          category: CATEGORY[type],
          supplier_code: supplier,
          sales_order_no: salesOrder,
          order_date: isoDate(po.order_date) ?? today(),
          status: complete ? "complete" : "open",
          updated_at: new Date(),
        };
        const [h] = yield* run.sql`
          INSERT INTO purchase_orders ${run.sql.insert({
            po_no: poNo,
            ...header,
            currency_code: yield* currencyOf(run, "suppliers", supplier),
            created_by: IMPORT_USER.id,
          })}
          ON CONFLICT (po_no) DO UPDATE SET ${run.sql.update(header)}
          RETURNING (xmax = 0) AS inserted
        `.pipe(Effect.flatMap(decodeInserted));
        count(run, "purchase_orders", h?.inserted ? "inserted" : "updated");
        yield* remember(run, "purchase_order", String(poNo), poNo);
        const lineIds = new Map<number, { id: number; partNo: string; description: string }>();
        for (const l of lines) {
          const board = type === "board";
          const partId = l.sundry
            ? null
            : board
              ? yield* ensureBoardPart(run, l.part_no)
              : yield* ensurePart(run, l.part_no, { description: text(l.description) });
          const quantity = num(l.quantity);
          const received = Math.max(0, quantity - Math.max(0, num(l.outstanding)));
          let unit = (yield* ensureCode(run, "unit", text(l.price_unit) || "EAC")) ?? "EAC";
          let basis: "per_unit" | "per_msf" = "per_unit";
          let sheetFt2: number | null = null;
          if (unit === "MSF") {
            const size = parseBoardPartNo(l.part_no);
            if (size) {
              basis = "per_msf";
              sheetFt2 = (size.deckle16 * size.chop16) / (256 * 144);
              unit = "EAC";
            } else {
              warn(
                run,
                "PO lines priced per 1000 ft² without a sheet size (priced per unit)",
                `${poNo}/${l.line}`,
              );
            }
          }
          const salesLine =
            salesOrder && partId
              ? [...run.ids.salesLines.entries()].find(
                  ([key, v]) => key.startsWith(`${salesOrder}/`) && v.partId === partId,
                )?.[1].id
              : undefined;
          const columns = {
            part_id: partId,
            description: text(l.description) || text(l.part_no),
            quantity,
            unit_code: unit,
            price: Math.max(0, num(l.price)),
            price_basis: basis,
            sheet_ft2: sheetFt2,
            due_on: isoDate(l.due_date),
            sales_order_line_id: salesLine ?? null,
            received_qty: received,
            status: received >= quantity ? "complete" : received > 0 ? "part_received" : "open",
          };
          const [r] = yield* run.sql`
            INSERT INTO purchase_order_lines ${run.sql.insert({ po_no: poNo, line_no: l.line, ...columns })}
            ON CONFLICT (po_no, line_no) DO UPDATE SET ${run.sql.update(columns)}
            RETURNING id, (xmax = 0) AS inserted
          `.pipe(Effect.flatMap(decodeIdRows));
          count(run, "purchase_order_lines", r!.inserted ? "inserted" : "updated");
          lineIds.set(l.line, {
            id: r!.id,
            partNo: text(l.part_no),
            description: text(l.description),
          });
        }
        // Goods-in: one GRN can hold several products of the PO.
        const perGrn = new Map<number, number>();
        for (const rc of po.receipts ?? []) {
          const grnNo = int(rc.grn_no);
          if (grnNo === null || num(rc.quantity) <= 0) continue;
          if (
            ownership(run, "goods_receipt", String(grnNo), existingGrns.has(grnNo)) === "foreign"
          ) {
            warn(run, "Already in RL One, not from an import (left as is)", `GRN ${grnNo}`);
            continue;
          }
          const product = text(rc.product);
          const all = [...lineIds.values()];
          const line =
            all.length === 1
              ? all[0]
              : all.find((l) => l.partNo === product || l.description === product);
          if (!line) {
            warn(
              run,
              "Goods-in lines not matched to a PO line (not imported)",
              `GRN ${grnNo} ${product}`,
            );
            continue;
          }
          const header = {
            po_no: poNo,
            supplier_advice_no: text(rc.advice_note),
            received_on: isoDate(rc.receipt_date) ?? today(),
          };
          const [g] = yield* run.sql`
            INSERT INTO goods_receipts ${run.sql.insert({ grn_no: grnNo, ...header, created_by: IMPORT_USER.id })}
            ON CONFLICT (grn_no) DO UPDATE SET ${run.sql.update(header)}
            RETURNING (xmax = 0) AS inserted
          `.pipe(Effect.flatMap(decodeInserted));
          if (!perGrn.has(grnNo))
            count(run, "goods_receipts", g?.inserted ? "inserted" : "updated");
          existingGrns.add(grnNo);
          yield* remember(run, "goods_receipt", String(grnNo), grnNo);
          const n = (perGrn.get(grnNo) ?? 0) + 1;
          perGrn.set(grnNo, n);
          const sourceKey = `${grnNo}/${n}`;
          const columns = { grn_no: grnNo, po_line_id: line.id, quantity: num(rc.quantity) };
          const known = keyOf(run, "goods_receipt_line", sourceKey);
          if (known !== undefined) {
            const updated = yield* run.sql`
              UPDATE goods_receipt_lines SET ${run.sql.update(columns)} WHERE id = ${known} RETURNING id
            `.pipe(Effect.flatMap(decodeIds));
            if (updated.length > 0) {
              count(run, "goods_receipt_lines", "updated");
              continue;
            }
          }
          const [gl] = yield* run.sql`
            INSERT INTO goods_receipt_lines ${run.sql.insert(columns)} RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
          count(run, "goods_receipt_lines", "inserted");
          yield* remember(run, "goods_receipt_line", sourceKey, gl!.id);
        }
      }),
    );
  }
});

// ---- stock -----------------------------------------------------------------------------
/**
 * Pallets as OrderlineBOX holds them now, each with an opening-balance movement so the
 * stock ledger adds up. On a later run a pallet's change is booked as an adjustment, and
 * an imported pallet no longer in OrderlineBOX is emptied.
 */
export const importStock = Effect.fn("OrderlineImport.stock")(function* (run: Run) {
  // `stock_history` holds parts that had no stock when the stock list was read: they are
  // still parts (and any pallet an earlier load gave them is emptied). A part in both
  // stages is read from `stock`.
  const inStock = new Set(run.snapshot.stock.map(({ data }) => `${data.kind}/${data.part_no}`));
  const parts = [
    ...run.snapshot.stock,
    ...run.snapshot.stockHistory.filter(({ data }) => !inStock.has(`${data.kind}/${data.part_no}`)),
  ];
  for (const { data: part } of parts) {
    yield* record(
      run,
      "pallets",
      `${part.kind} ${part.part_no}`,
      Effect.gen(function* () {
        const partId =
          part.kind === "board"
            ? yield* ensureBoardPart(run, part.part_no)
            : yield* ensurePart(run, part.part_no, { description: text(part.description) });
        if (partId === null) {
          count(run, "pallets", "skipped");
          warn(run, "Stock of parts RL One cannot name (not imported)", part.part_no);
          return;
        }
        const unitCost = Math.max(0, num(part.unit_cost));
        const seen = new Set<string>();
        for (const [i, p] of (part.pallets ?? []).entries()) {
          const quantity = Math.max(0, num(p.quantity));
          const sourceKey = `${part.kind}/${part.part_no}/${text(p.pallet_key) || i}`;
          seen.add(sourceKey);
          const wo = int(p.works_order);
          const columns = {
            part_id: partId,
            location_code:
              (yield* ensureCode(run, "location", text(p.location) || "WHSE")) ?? "WHSE",
            pallet_type_code: yield* ensureCode(run, "pallet_type", p.pallet_type),
            reference: text(p.reference),
            unit_cost: unitCost,
            works_order_no: wo !== null && run.ids.worksOrders.has(wo) ? wo : null,
          };
          yield* setPallet(run, sourceKey, partId, quantity, columns);
        }
        // Pallets imported before that OrderlineBOX no longer has.
        const prefix = `pallet|${part.kind}/${part.part_no}/`;
        for (const [key, id] of run.keys) {
          if (!key.startsWith(prefix) || seen.has(key.slice("pallet|".length))) continue;
          yield* setPallet(run, key.slice("pallet|".length), partId, 0, {}, id);
        }
      }),
    );
  }
});

const decodePallet = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, quantity: Schema.Number, unitCost: Schema.Number })),
);
const decodeStock = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Number })));

const setPallet = (
  run: Run,
  sourceKey: string,
  partId: number,
  quantity: number,
  columns: Record<string, unknown>,
  knownId?: number,
) =>
  Effect.gen(function* () {
    const sql = run.sql;
    const id = knownId ?? keyOf(run, "pallet", sourceKey);
    const [current] =
      id === undefined
        ? []
        : yield* sql`
            SELECT id, quantity::float8 AS quantity, unit_cost::float8 AS "unitCost"
            FROM pallets WHERE id = ${id}
          `.pipe(Effect.flatMap((rows) => decodePallet(rows).pipe(Effect.orDie)));
    let palletId: number;
    let delta: number;
    if (current) {
      palletId = current.id;
      delta = quantity - current.quantity;
      yield* sql`
        UPDATE pallets SET ${sql.update({
          ...columns,
          quantity,
          closed_at: quantity === 0 ? new Date() : null,
        })} WHERE id = ${palletId}
      `;
      count(run, "pallets", "updated");
    } else {
      if (quantity === 0) return;
      const [r] = yield* sql`
        INSERT INTO pallets ${sql.insert({ ...columns, part_id: partId, quantity })} RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      palletId = r!.id;
      delta = quantity;
      count(run, "pallets", "inserted");
      yield* remember(run, "pallet", sourceKey, palletId);
    }
    if (delta === 0) return;
    const [stock] = yield* sql`
      SELECT coalesce(sum(quantity), 0)::float8 AS n FROM pallets WHERE part_id = ${partId}
    `.pipe(Effect.flatMap((rows) => decodeStock(rows).pipe(Effect.orDie)));
    yield* sql`
      INSERT INTO stock_movements ${sql.insert({
        part_id: partId,
        pallet_id: palletId,
        type: "adjustment",
        quantity_delta: delta,
        unit_cost: Number(columns.unit_cost ?? current?.unitCost ?? 0),
        reference: current
          ? "Stock changed in the old system"
          : "Opening stock from the old system",
        reason_text: "Stock as the old system held it",
        stock_after: stock!.n,
        created_by: IMPORT_USER.id,
      })}
    `;
    count(run, "stock_movements", "inserted");
  });

// ---- despatches ------------------------------------------------------------------------
export const importDespatches = Effect.fn("OrderlineImport.despatches")(function* (run: Run) {
  const orders = new Map<number, SalesOrder>();
  for (const { data } of run.snapshot.salesOrders) {
    const n = int(data.sales_order);
    if (n !== null) orders.set(n, data);
  }
  for (const { data: d } of run.snapshot.despatches) {
    const orderNo = int(d.sales_order);
    const line = run.ids.salesLines.get(`${orderNo}/${d.line}`);
    const order = orderNo === null ? undefined : orders.get(orderNo);
    if (!line || !order) {
      warn(run, "Shipments whose order line was not imported", `${text(d.sales_order)}/${d.line}`);
      continue;
    }
    const despatches = d.despatches ?? [];
    for (const [i, x] of despatches.entries()) {
      const despatchNo = int(x.despatch_note);
      if (despatchNo === null || num(x.quantity) <= 0) continue;
      if (
        ownership(run, "despatch", String(despatchNo), run.ids.despatches.has(despatchNo)) ===
        "foreign"
      ) {
        count(run, "despatch_notes", "skipped");
        warn(run, "Already in RL One, not from an import (left as is)", `despatch ${despatchNo}`);
        continue;
      }
      yield* record(
        run,
        "despatch_notes",
        String(despatchNo),
        Effect.gen(function* () {
          const customer = yield* ensureCustomer(run, order.customer);
          if (customer === null) return;
          const header = {
            customer_code: customer,
            delivery_address_id: deliveryAddressId(run, customer, order.delivery_address_no),
            despatch_date: isoDate(x.despatch_date) ?? isoDate(order.order_date) ?? today(),
            narrative: text(x.narrative),
            status: "confirmed",
          };
          const [h] = yield* run.sql`
            INSERT INTO despatch_notes ${run.sql.insert({
              despatch_no: despatchNo,
              ...header,
              created_by: IMPORT_USER.id,
            })}
            ON CONFLICT (despatch_no) DO UPDATE SET ${run.sql.update(header)}
            RETURNING (xmax = 0) AS inserted
          `.pipe(Effect.flatMap(decodeInserted));
          if (
            !run.ids.despatches.has(despatchNo) ||
            keyOf(run, "despatch", String(despatchNo)) === undefined
          )
            count(run, "despatch_notes", h?.inserted ? "inserted" : "updated");
          run.ids.despatches.add(despatchNo);
          yield* remember(run, "despatch", String(despatchNo), despatchNo);
          const sourceKey = `${despatchNo}/${orderNo}/${d.line}`;
          const columns = {
            despatch_no: despatchNo,
            sales_order_line_id: line.id,
            part_id: line.partId,
            quantity: num(x.quantity),
            complete_line: d.line_complete === true && i === despatches.length - 1,
          };
          const known = keyOf(run, "despatch_line", sourceKey);
          let id: number | undefined;
          if (known !== undefined) {
            const [u] = yield* run.sql`
              UPDATE despatch_lines SET ${run.sql.update(columns)} WHERE id = ${known} RETURNING id
            `.pipe(Effect.flatMap(decodeIds));
            id = u?.id;
            if (id !== undefined) count(run, "despatch_lines", "updated");
          }
          if (id === undefined) {
            const [r] = yield* run.sql`
              INSERT INTO despatch_lines ${run.sql.insert(columns)} RETURNING id
            `.pipe(Effect.flatMap(decodeIds));
            id = r!.id;
            count(run, "despatch_lines", "inserted");
            yield* remember(run, "despatch_line", sourceKey, id);
          }
          run.ids.despatchLines.set(`${despatchNo}/${line.id}`, id);
        }),
      );
    }
  }
});

// ---- invoices --------------------------------------------------------------------------
export const importInvoices = Effect.fn("OrderlineImport.invoices")(function* (run: Run) {
  const existing = yield* numbers(run, "SELECT invoice_no::float8 AS n FROM invoices");
  const awaiting = new Set(
    listRows(run.snapshot, "invoices-awaiting-printing", InvoiceListRow).map((r) =>
      text(r.invoice_no),
    ),
  );
  const notPosted = new Set(
    listRows(run.snapshot, "invoices-not-updated", InvoiceListRow).map((r) => text(r.invoice_no)),
  );
  for (const { key, data } of run.snapshot.invoices) {
    const inv = data.invoice;
    const invoiceNo = int(inv.invoice_no);
    if (invoiceNo === null) {
      count(run, "invoices", "skipped");
      warn(run, "Document numbers RL One cannot hold (not imported)", `invoice ${inv.invoice_no}`);
      continue;
    }
    if (inv.credit_note === true || key.startsWith("C")) {
      count(run, "invoices", "skipped");
      warn(
        run,
        "Credit notes (not imported: the credited invoice is not known)",
        String(invoiceNo),
      );
      continue;
    }
    if (ownership(run, "invoice", String(invoiceNo), existing.has(invoiceNo)) === "foreign") {
      count(run, "invoices", "skipped");
      warn(run, "Already in RL One, not from an import (left as is)", `invoice ${invoiceNo}`);
      continue;
    }
    yield* record(
      run,
      "invoices",
      String(invoiceNo),
      Effect.gen(function* () {
        const customer = yield* ensureCustomer(run, inv.customer);
        if (customer === null) {
          count(run, "invoices", "skipped");
          warn(run, "Documents with no customer (not imported)", `invoice ${invoiceNo}`);
          return;
        }
        const despatchNo = run.ids.despatches.has(invoiceNo) ? invoiceNo : null;
        const manual = invoiceNo >= 700000 && invoiceNo <= 899999;
        if (despatchNo === null && !manual)
          warn(
            run,
            "Invoices without their shipment (imported without the link)",
            String(invoiceNo),
          );
        const so = int(inv.sales_order);
        const status = invoiceStatus(data.status?.status, {
          awaitingPrint: awaiting.has(text(inv.invoice_no)),
          notPosted: notPosted.has(text(inv.invoice_no)),
        });
        const date = isoDate(inv.invoice_date) ?? today();
        const header = {
          type: manual ? "manual_invoice" : "invoice",
          customer_code: customer,
          delivery_address_id: deliveryAddressId(run, customer, data.status?.delivery_address_no),
          despatch_no: despatchNo,
          sales_order_no: so !== null && run.ids.salesOrders.has(so) ? so : null,
          invoice_date: date,
          customer_po: text(inv.customer_order),
          narrative: text(inv.narrative),
          goods_total: num(inv.goods_total),
          tax_total: num(inv.tax_total),
          total: num(inv.total),
          status,
          issued_at: status === "pending" ? null : date,
          posted_at: status === "posted" ? date : null,
        };
        const [h] = yield* run.sql`
          INSERT INTO invoices ${run.sql.insert({
            invoice_no: invoiceNo,
            ...header,
            currency_code: yield* currencyOf(run, "customers", customer),
            created_by: IMPORT_USER.id,
          })}
          ON CONFLICT (invoice_no) DO UPDATE SET ${run.sql.update(header)}
          RETURNING id, (xmax = 0) AS inserted
        `.pipe(Effect.flatMap(decodeIdRows));
        count(run, "invoices", h!.inserted ? "inserted" : "updated");
        existing.add(invoiceNo);
        yield* remember(run, "invoice", String(invoiceNo), h!.id);
        const statusLines = new Map(
          (data.status?.lines ?? []).map((l) => [Math.round(num(l.item)), l] as const),
        );
        for (const [i, l] of (inv.lines ?? []).entries()) {
          const lineNo = Math.round(num(l.item)) || i + 1;
          const extra = statusLines.get(lineNo);
          const partNo = text(l.part_no);
          const partId = partNo
            ? yield* ensurePart(run, partNo, { customer, description: text(l.description) })
            : null;
          const salesLine =
            so !== null && partId !== null
              ? [...run.ids.salesLines.entries()].find(
                  ([k, v]) => k.startsWith(`${so}/`) && v.partId === partId,
                )?.[1].id
              : undefined;
          const unit = unitForPer(l.per);
          if (unit === null)
            warn(
              run,
              "Invoice lines with an unusual price unit (priced each)",
              `${invoiceNo}/${lineNo}`,
            );
          // The rate the line was charged at is the code's rate; a line that does not say
          // leaves the code's rate unset, so issuing refuses it rather than charge 0%.
          const chargedRate = num(extra?.tax_rate, Number.NaN);
          const taxCode = extra
            ? yield* ensureCode(
                run,
                "tax_code",
                extra.tax_code,
                Number.isFinite(chargedRate) && chargedRate >= 0 ? { ratePct: chargedRate } : {},
              )
            : null;
          const columns = {
            sales_order_line_id: salesLine ?? null,
            despatch_line_id:
              despatchNo !== null && salesLine !== undefined
                ? (run.ids.despatchLines.get(`${despatchNo}/${salesLine}`) ?? null)
                : null,
            part_id: partId,
            description: text(l.description) || partNo,
            quantity: Math.max(0, num(l.quantity)),
            price: num(l.price),
            price_unit_code: unit ?? "EAC",
            goods_value: num(l.goods_value),
            tax_code: taxCode,
            tax_rate_pct: num(extra?.tax_rate),
            tax_value: num(l.tax_value),
            cost_price: num(extra?.cost_price),
            is_charge: extra?.extra_charge === true || partId === null,
          };
          const [r] = yield* run.sql`
            INSERT INTO invoice_lines ${run.sql.insert({ invoice_id: h!.id, line_no: lineNo, ...columns })}
            ON CONFLICT (invoice_id, line_no) DO UPDATE SET ${run.sql.update(columns)}
            RETURNING (xmax = 0) AS inserted
          `.pipe(Effect.flatMap(decodeInserted));
          count(run, "invoice_lines", r?.inserted ? "inserted" : "updated");
        }
      }),
    );
  }
});

// ---- CRM tasks -------------------------------------------------------------------------
export const importCrmTasks = Effect.fn("OrderlineImport.crmTasks")(function* (run: Run) {
  const byDescription = new Map<string, string>();
  for (const t of listRows(run.snapshot, "crm-task-types", CrmTaskTypeRow)) {
    const code = referenceCode(t.task);
    if (code) byDescription.set(text(t.description).toLowerCase(), code);
  }
  const lists = [
    ["crm-tasks-outstanding", false],
    ["crm-tasks-complete", true],
  ] as const;
  for (const [name, completed] of lists) {
    for (const t of listRows(run.snapshot, name, CrmTaskRow)) {
      const taskKey = text(t.task_key);
      const due = isoDate(t.due_date);
      if (taskKey === "" || due === null) {
        count(run, "crm_tasks", "skipped");
        continue;
      }
      yield* record(
        run,
        "crm_tasks",
        taskKey,
        Effect.gen(function* () {
          const customer = yield* ensureCustomer(run, t.customer);
          const typeCode =
            byDescription.get(text(t.task).toLowerCase()) ??
            (yield* ensureCode(run, "crm_task_type", t.task));
          if (customer === null || typeCode === null) {
            count(run, "crm_tasks", "skipped");
            warn(run, "CRM tasks without a customer or task type (not imported)", taskKey);
            return;
          }
          const specNo = int(t.spec_ref);
          const user = text(t.user);
          const columns = {
            customer_code: customer,
            task_type_code: typeCode,
            due_on: due,
            notes: user ? `Assigned in OrderlineBOX to: ${user}` : "",
            spec_id: specNo !== null ? (run.ids.specs.get(specNo) ?? null) : null,
            completed_at: completed ? due : null,
            completion_note: completed ? "Completed in OrderlineBOX" : "",
          };
          const known = keyOf(run, "crm_task", taskKey);
          if (known !== undefined) {
            const [u] = yield* run.sql`
              UPDATE crm_tasks SET ${run.sql.update(columns)} WHERE id = ${known} RETURNING id
            `.pipe(Effect.flatMap(decodeIds));
            // Gone: staff have deleted it in RL One, and it is not brought back.
            count(run, "crm_tasks", u ? "updated" : "skipped");
            return;
          }
          const [r] = yield* run.sql`
            INSERT INTO crm_tasks ${run.sql.insert({ ...columns, created_by: IMPORT_USER.id })} RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
          count(run, "crm_tasks", "inserted");
          yield* remember(run, "crm_task", taskKey, r!.id);
        }),
      );
    }
  }
});
