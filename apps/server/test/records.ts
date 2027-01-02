import * as Effect from "effect/Effect";
import { addDays } from "../src/production/Calendar.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { type Columns, day, fixtures, insert, rpc, sql, update, zz } from "./support.ts";

/**
 * What tests need on file before the thing they are about, made of `fixtures` and the RPCs staff
 * use. Each call makes records of its own, with new ZZ codes, and returns what its callers read
 * next. A value a test checks is given by the test, not left to a default here.
 */

interface SpecOptions extends NonNullable<Parameters<typeof fixtures.spec>[1]> {
  /** Whose it is: a new customer unless given. */
  readonly customerCode?: string;
  /** What a new customer is charged in tax: nothing unless given. */
  readonly taxPct?: number;
  /** Any other columns of a new customer. */
  readonly customer?: Columns;
}

/** A customer and an approved spec of theirs, that nobody has ordered or made. */
export const newSpec = ({ customerCode, taxPct, customer, ...options }: SpecOptions = {}) =>
  Effect.gen(function* () {
    const code = customerCode ?? (yield* fixtures.customer(zz("C"), { taxPct, ...customer }));
    return { customerCode: code, ...(yield* fixtures.spec(code, options)) };
  });

/** A customer and an item of theirs: its spec, and the finished part that is kept in stock. */
export const newItem = (options: SpecOptions = {}) =>
  Effect.gen(function* () {
    const spec = yield* newSpec(options);
    const partId = yield* fixtures.finishedPart(spec.specVersionId, spec.customerCode);
    return { ...spec, partId };
  });

/** Puts `quantity` of a part into stock, on a pallet of its own, and gives the pallet. */
export const intoStock = (
  partId: number,
  quantity: number,
  more: Partial<Parameters<StockLedger["Service"]["receive"]>[0]> = {},
) =>
  StockLedger.use((ledger) =>
    ledger.receive({
      type: "production_receipt",
      partId,
      quantity,
      unitCost: 0.4,
      reference: "test stock",
      ...more,
    }),
  );

/** Puts sheets of board into stock, at $3.22 a sheet, and gives the pallet. */
export const boardIntoStock = (
  partId: number,
  quantity: number,
  more: Parameters<typeof intoStock>[2] = {},
) => intoStock(partId, quantity, { type: "adjustment", unitCost: 3.22, ...more });

/** A new grade's stock sheet, and a pallet of so many of them in stock, at $3.22 a sheet. */
export const boardPallet = (quantity: number, more: Parameters<typeof intoStock>[2] = {}) =>
  Effect.gen(function* () {
    const board = yield* fixtures.boardPart();
    return { ...board, palletId: yield* boardIntoStock(board.partId, quantity, more) };
  });

/** A box style, with what its box is made of if that is more than one piece; gives its id. */
export const newStyle = (description: string, components: ReadonlyArray<Columns> = []) =>
  Effect.gen(function* () {
    yield* sql`INSERT INTO flutes (code) VALUES ('ZZF') ON CONFLICT (code) DO NOTHING`;
    const styleId = yield* insert("styles", { styleNo: zz("ST"), fluteCode: "ZZF", description });
    for (const [i, component] of components.entries()) {
      yield* insert("style_components", { styleId, componentNo: i + 1, ...component });
    }
    return styleId;
  });

/** An open job for 100 of a part, that no order asked for and with no steps; gives its number. */
export const jobWithoutSteps = (partId: number, columns: Columns = {}) =>
  Effect.gen(function* () {
    const woNo = yield* (yield* Sequences).next("job");
    const job = { woNo, partId, quantity: 100, dueOn: "2033-03-03", ...columns };
    yield* insert("works_orders", job);
    return woNo;
  });

/** An open purchase order with these lines, written straight to the database. `order` sets its columns. */
export const purchaseOrder = (
  supplierCode: string,
  lines: ReadonlyArray<Columns>,
  order: Columns = {},
) =>
  Effect.gen(function* () {
    const poNo = yield* (yield* Sequences).next("purchase");
    const type = { type: "board", category: "raw_material" };
    yield* insert("purchase_orders", { poNo, ...type, supplierCode, ...order });
    const lineIds: Array<number> = [];
    for (const [i, line] of lines.entries()) {
      const row = { poNo, lineNo: i + 1, description: "ZZ board", ...line };
      lineIds.push(yield* insert("purchase_order_lines", row));
    }
    return { poNo, lineIds, lineId: lineIds[0]! };
  });

/** What job `woNo` made, booked into stock for it. */
export const madeIntoStock = (woNo: number, partId: number, quantity: number) =>
  Effect.gen(function* () {
    const sourceJobReceiptId = yield* insert("job_receipts", { woNo, quantity });
    return yield* intoStock(partId, quantity, { worksOrderNo: woNo, sourceJobReceiptId });
  });

interface LineColumns extends Columns {
  readonly quantity?: number;
  /** Gives the line an open job, with a step on each of these machines. */
  readonly job?: ReadonlyArray<string>;
}
interface OrderLine extends LineColumns {
  readonly partId: number;
}

/**
 * An open order with these lines, each 100 at 1.00 each unless it says otherwise, written straight
 * to the database: nothing is priced, checked, planned or told. `order` sets columns of the order,
 * and its `charges`. Gives each line's id, and its job's number for one that has a `job`.
 */
export const salesOrder = (
  customerCode: string,
  lines: ReadonlyArray<OrderLine>,
  { charges = [], ...order }: Columns & { readonly charges?: ReadonlyArray<Columns> } = {},
) =>
  Effect.gen(function* () {
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* insert("sales_orders", { orderNo, customerCode, customerPo: "PO-ZZ1", ...order });
    const made: Array<{ readonly lineId: number; readonly woNo: number }> = [];
    for (const [i, { job, ...columns }] of lines.entries()) {
      const line = {
        orderNo,
        lineNo: i + 1,
        orderType: "sales_and_works",
        quantity: 100,
        price: 1,
        priceUnitCode: "EAC",
        costPrice: 0.5,
        dueOn: "2026-12-01",
        ...columns,
      };
      const { partId, quantity, dueOn } = line;
      const lineId = yield* insert("sales_order_lines", line);
      const woNo = orderNo * 100 + line.lineNo;
      if (job) {
        yield* insert("works_orders", { woNo, salesOrderLineId: lineId, partId, quantity, dueOn });
        for (const [step, machineCode] of job.entries()) {
          const seq = 20 + 10 * step;
          yield* insert("job_operations", { woNo, seq, machineCode, plannedQty: quantity });
        }
      }
      made.push({ lineId, woNo });
    }
    for (const charge of charges) yield* insert("sales_order_charges", { orderNo, ...charge });
    return { orderNo, lines: made, ...made[0]! };
  });

/**
 * A new item, an order of these lines of it (one, unless given), and all of it in stock to ship:
 * made for `unitCost` each, or as many as `stock` says. `order` sets columns of the order. The
 * customer is charged 5% tax unless given, as what ships is invoiced.
 */
export const readyToShip = (
  lines: ReadonlyArray<LineColumns> = [{}],
  {
    stock,
    unitCost,
    order,
    ...item
  }: Omit<SpecOptions, "machines"> & {
    readonly stock?: number;
    readonly unitCost?: number;
    readonly order?: Parameters<typeof salesOrder>[2];
  } = {},
) =>
  Effect.gen(function* () {
    const made = yield* newItem({ taxPct: 5, ...item });
    const { partId, customerCode } = made;
    const ordered = yield* salesOrder(
      customerCode,
      lines.map((line) => ({ partId, ...line })),
      order,
    );
    const wanted = lines.reduce((sum, { quantity = 100 }) => sum + quantity, 0);
    const cost = unitCost === undefined ? {} : { unitCost };
    const palletId = yield* intoStock(partId, stock ?? wanted, cost);
    return { ...made, ...ordered, palletId };
  });

/** A place of the customer's to deliver to, with any other columns of it; gives its id. */
export const deliveryAddress = (customerCode: string, number: number, columns: Columns = {}) =>
  insert("delivery_addresses", {
    customerCode,
    number,
    name: `ZZ Site ${number}`,
    addressLines: ["1 ZZ Road"],
    city: "Testville",
    region: "BC",
    ...columns,
  });

/** Calls off so many of an order line for a day, as its `seq`th instalment; gives its id. */
export const callOff = (
  salesOrderLineId: number,
  seq: number,
  dueOn: string,
  quantity: number,
  reference = "",
) => insert("sales_order_call_offs", { salesOrderLineId, seq, dueOn, quantity, reference });

type Despatch = Parameters<typeof rpc.createDespatch>[0];

/** Ships order lines on one BOL: `shipLines(customerCode, [[lineId, 100]])`, with what else the BOL says. */
export const shipLines = (
  customerCode: string,
  lines: ReadonlyArray<
    readonly [lineId: number, quantity: number, more?: Partial<Despatch["lines"][number]>]
  >,
  more: Partial<Despatch> = {},
) =>
  rpc.createDespatch({
    customerCode,
    lines: lines.map(([salesOrderLineId, quantity, line]) => ({
      salesOrderLineId,
      quantity,
      ...line,
    })),
    ...more,
  });

type Invoice = Parameters<typeof rpc.createManualInvoice>[0];

/** A manual invoice, issued, as it reads then: 10 boxes at 2.00 unless given other lines. */
export const issuedInvoice = (
  customerCode: string,
  lines: Invoice["lines"] = [{ description: "ZZ boxes", quantity: 10, price: 2 }],
  more: Partial<Invoice> = {},
) =>
  Effect.gen(function* () {
    const { invoiceNo } = yield* rpc.createManualInvoice({ customerCode, lines, ...more });
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    return yield* rpc.getInvoice({ invoiceNo });
  });

/**
 * Credits lines of an invoice, the goods not coming back: `creditLines(invoiceNo, [[lineId, 10]])`.
 * A third figure is the price credited a unit, for goods that were kept.
 */
export const creditLines = (
  invoiceNo: number,
  lines: ReadonlyArray<readonly [invoiceLineId: number, quantity: number, price?: number]>,
  more: Partial<Parameters<typeof rpc.createCreditNote>[0]> = {},
) =>
  rpc.createCreditNote({
    invoiceNo,
    narrative: "ZZ credit",
    goodsBack: "not_returned",
    lines: lines.map(([invoiceLineId, quantity, price]) => ({
      invoiceLineId,
      quantity,
      ...(price === undefined ? {} : { price }),
    })),
    ...more,
  });

type FromSpec = Parameters<typeof rpc.createOrderFromSpec>[0];

/** Orders 1,000 of an item for 4 March 2033, as staff enter it, unless `more` says otherwise. */
export const orderItem = (specNo: string, more: Partial<FromSpec> = {}) =>
  rpc.createOrderFromSpec({ specNo, quantity: 1000, dueOn: day("2033-03-04"), ...more }).pipe(
    Effect.map(({ order, line }) => ({
      order,
      orderNo: order.orderNo,
      line,
      lineId: line.id,
      partId: line.partId,
      woNo: line.worksOrderNo!,
    })),
  );

/** An `orderItem` of a new customer's new item (`item`), which has a step on each of two machines. */
export const newOrder = (order: Partial<FromSpec> = {}, item: SpecOptions = {}) =>
  Effect.gen(function* () {
    const spec = yield* newSpec({ machines: 2, ...item });
    return { ...spec, ...(yield* orderItem(spec.specNo, order)) };
  });

/** Somebody to book work for: a new operator's code. */
export const newOperator = Effect.suspend(() => fixtures.referenceCode("operator", zz("OP")));

/** What a test reads of a job, and an operator to book on it. `op(machine)` is a step's id. */
export const jobToBook = (woNo: number) =>
  Effect.gen(function* () {
    const reload = rpc.getWorksOrder({ woNo });
    const job = yield* reload;
    const step = (machine: string) => job.operations.find((o) => o.machineCode === machine)!;
    const operatorCode = yield* newOperator;
    return { woNo, job, step, op: (machine: string) => step(machine).id, operatorCode, reload };
  });

/** A job for stock, as staff raise it: 1,000 of a new item (`item`) over two new machines. */
export const newStockJob = (
  job: Partial<Parameters<typeof rpc.createStockWorksOrder>[0]> = {},
  item: SpecOptions = {},
) =>
  Effect.gen(function* () {
    const made = yield* newItem({ machines: 2, ...item });
    const { woNo } = yield* rpc.createStockWorksOrder({
      partId: made.partId,
      quantity: 1000,
      dueOn: day("2033-03-03"),
      ...job,
    });
    return { ...made, ...(yield* jobToBook(woNo)) };
  });

/**
 * A job for an order, written straight to the database: 1,000 of a new item (`item`) over two new
 * machines, due 3 March 2033. `line` sets columns of the order's line.
 */
export const newOrderJob = (line: Columns = {}, item: SpecOptions = {}) =>
  Effect.gen(function* () {
    const made = yield* newItem({ machines: 2, ...item });
    const { partId, customerCode, machines } = made;
    const { orderNo, lineId, woNo } = yield* salesOrder(customerCode, [
      { partId, quantity: 1000, dueOn: "2033-03-03", ...line, job: machines },
    ]);
    return { ...made, orderNo, lineId, ...(yield* jobToBook(woNo)) };
  });

/** Plans a step for a day, at a place in the machine's run order of it, whatever else is planned. */
export const planStep = (
  id: number,
  plannedOn: string | null,
  sequenceOnDay: number | null = null,
) => update("job_operations", { id }, { plannedOn, sequenceOnDay });

const weekday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/**
 * March of a year, for what reports say of work booked in it: the whole month as their `range`, a
 * Monday and the Tuesday after it, and how many days of the company week (Tuesday to Friday) it
 * has. `at` is an hour of one of its days at the plant, which is on PST then.
 */
export const marchOf = (year: number) => {
  const range = { from: day(`${year}-03-01`), to: day(`${year}-03-31`) };
  const eighth = addDays(range.from, 7);
  const mon = addDays(eighth, (8 - weekday(eighth)) % 7);
  const workingDays = Array.from({ length: 31 }, (_, i) => weekday(addDays(range.from, i))).filter(
    (d) => d >= 2 && d <= 5,
  ).length;
  const at = (date: string, hour = 10) =>
    new Date(`${date}T${String(hour).padStart(2, "0")}:00:00-08:00`);
  return { range, mon, tue: addDays(mon, 1), workingDays, at };
};

/** How much of a part is in stock, on all its pallets. */
export const stockOf = (partId: number) =>
  sql<{ quantity: number }>`
    SELECT coalesce(sum(quantity), 0)::float8 AS quantity FROM pallets WHERE part_id = ${partId}
  `.pipe(Effect.map(([row]) => row!.quantity));
