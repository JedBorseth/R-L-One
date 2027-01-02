import type { CustomerCode, IsoDate, RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { addDays } from "../production/Calendar.ts";
import { groupBy } from "../shared/groupBy.ts";
import type { Payloads } from "../shared/payload.ts";
import { rowsOf } from "../shared/rows.ts";
import {
  addWorkingDays,
  at,
  customerCodes,
  earlierDay,
  HAULIERS,
  houseAccount,
  kitPartNos,
  machineCrews,
  makeRandom,
  materialGrades,
  type Random,
  sixteenths,
  styles,
  sundryPartNos,
  weekdayOnOrAfter,
  weekdayOnOrBefore,
} from "./catalogue.ts";
import type { SpecInfo } from "./load.ts";
import { adviceNo, customerPo, round2, type Tools } from "./tools.ts";

/**
 * The features that sit on top of the year's trading (loaded by `load.ts`): call-off
 * schedules, outwork and bought-in products, sundry and stocked-product POs, customer order
 * status links, a price roll-back, proofs of delivery, quote CRM and stocktakes. All through
 * the RPC handlers, signed in as the seed user, with dates relative to today.
 */

type Calls = Payloads<typeof RlOneRpcs>;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

const readOrders = rowsOf({ orderNo: Schema.Int, customerCode: Schema.String });
const readIds = rowsOf({ id: Schema.Int });
const readDespatches = rowsOf({ despatchNo: Schema.Int, despatchDate: Schema.String });
const readQuotes = rowsOf({ quoteNo: Schema.Int });

interface FeatureContext extends Tools {
  readonly random: Random;
  readonly specs: ReadonlyArray<SpecInfo>;
  /** Book a job's operations between two days (see `load.ts`); returns the quantity made. */
  readonly runJob: (
    woNo: number,
    spec: SpecInfo,
    quantity: number,
    from: IsoDate,
    to: IsoDate,
    options?: { readonly firstOnly?: boolean },
  ) => Effect.Effect<number, unknown>;
  /** The customer price increase applied before the year's orders. */
  readonly increaseId: number;
}

/** A product of a steady account: ordered all year, not lapsed, on stop or a quote. */
const steady = ({ customer, product }: SpecInfo) =>
  product.quote === undefined &&
  product.introDay === undefined &&
  customer.volume > 0 &&
  customer.endDay === undefined &&
  customer.startDay === undefined &&
  customer.since === undefined;

/** The outside process a supplier does in place of a machine. */
const outsideProcess: Record<string, string> = { GLUE1: "GLUE", ASSY1: "ASSY", STCH1: "OTHER" };

/** A one-page PDF with a few lines of text: a made-up signed proof of delivery. */
const proofPdf = (lines: ReadonlyArray<string>): Uint8Array => {
  const text = lines
    .map((line, i) => `BT /F1 12 Tf 72 ${720 - i * 20} Td (${line.replace(/[()\\]/g, "")}) Tj ET`)
    .join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R " +
      "/Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: Array<number> = [];
  for (const [i, object] of objects.entries()) {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
};

/** An item with its prices, approved. */
const approvedItem = Effect.fn("seed.approvedItem")(function* (
  { client }: Tools,
  input: Calls["createSpec"],
  breaks: Calls["setSpecQtyBreaks"]["breaks"],
) {
  const { specNo } = yield* client.createSpec(input);
  yield* client.setSpecQtyBreaks({ specNo, breaks });
  yield* client.setSpecStatus({ specNo, status: "approved" });
  return specNo;
});

/**
 * Call-off schedules, outwork, bought-in products, sundry and stocked-product POs, supplier
 * addresses, order status links, a price roll-back and proofs of delivery. Runs after the
 * year's orders and before the invoice runs, so its despatches are invoiced with the rest.
 */
export const seedOrderFeatures = Effect.fn("seed.orderFeatures")(function* (ctx: FeatureContext) {
  const { sql, client, random, today, yesterday, runJob, stamped, dated, adjustStock } = ctx;
  const seeded = sql.in(customerCodes);
  const daysAgo = (days: number) => weekdayOnOrBefore(addDays(today, -days));
  const pool = ctx.specs.filter(steady);
  const used = new Set<string>();
  /** A steady product, each from a customer not picked before. */
  const pickSpec = (filter: (spec: SpecInfo) => boolean = () => true) => {
    const candidates = pool.filter((s) => filter(s) && !used.has(s.customer.code));
    const spec = random.pick(candidates.length > 0 ? candidates : pool.filter(filter));
    used.add(spec.customer.code);
    return spec;
  };

  const placeOrder = Effect.fn("seed.placeOrder")(function* (
    spec: SpecInfo,
    quantity: number,
    orderDate: IsoDate,
    dueOn: IsoDate,
  ) {
    const { order, line } = yield* client.createOrderFromSpec({
      specNo: spec.specNo,
      quantity,
      orderDate,
      dueOn,
      customerPo: customerPo(random),
    });
    const woNo = line.worksOrderNo!;
    yield* client.markJobSheetPrinted({ woNo });
    return { spec, lineId: line.id, price: line.price ?? 0, woNo, customerPo: order.customerPo };
  });
  type Placed = Effect.Success<ReturnType<typeof placeOrder>>;

  const ship = (
    { spec: { customer }, lineId }: Placed,
    day: IsoDate,
    line: { readonly quantity: number; readonly callOffId?: number },
  ) =>
    stamped(
      at(day, 13.5),
      client.createDespatch({
        customerCode: customer.code,
        despatchDate: day,
        haulier: customer.deliveryCode === "PICKUP" ? "Customer pickup" : HAULIERS[1]!,
        lines: [{ salesOrderLineId: lineId, ...line }],
      }),
    );

  /** Receives everything on a PO. */
  const receiveAll = (
    po: {
      readonly poNo: number;
      readonly lines: ReadonlyArray<{ readonly id: number; readonly quantity: number }>;
    },
    day: IsoDate,
    hour: number,
  ) =>
    ctx.receive(
      po.poNo,
      day,
      hour,
      adviceNo(random),
      po.lines.map((l) => ({ poLineId: l.id, quantity: l.quantity })),
    );

  // ---- call-off schedules ----------------------------------------------------------------

  yield* Effect.log("Call-offs, outwork, bought-in products, POs, status links, proofs");
  const schedules = [
    { orderedDaysAgo: 45, multiple: 4, instalments: [-28, -10, 9, 30], shipped: 2 },
    { orderedDaysAgo: 22, multiple: 3, instalments: [-6, 6, 20], shipped: 1 },
  ];
  for (const plan of schedules) {
    const spec = pickSpec();
    const quantity = spec.breaks[1]! * plan.multiple;
    const days = plan.instalments.map((d) => weekdayOnOrAfter(addDays(today, d)));
    const orderDate = daysAgo(plan.orderedDaysAgo);
    const order = yield* placeOrder(spec, quantity, orderDate, days.at(-1)!);
    // The job makes the whole blanket up front; the stock waits for each call-off.
    const [from, to] = [addWorkingDays(orderDate, 2), addWorkingDays(orderDate, 6)];
    yield* runJob(order.woNo, spec, quantity, from, to);
    const each = Math.floor(quantity / days.length / 50) * 50;
    const schedule = yield* client.setCallOffs({
      lineId: order.lineId,
      callOffs: days.map((dueOn, i) => ({
        dueOn,
        quantity: i === days.length - 1 ? quantity - each * i : each,
        reference: `${order.customerPo}-R${i + 1}`,
      })),
    });
    for (const { id, dueOn, quantity } of schedule.callOffs.slice(0, plan.shipped)) {
      yield* ship(order, dueOn, { quantity, callOffId: id });
    }
  }

  // ---- kits --------------------------------------------------------------------------------

  // A customer's box and partition sold as one kit with two bought-in pulp inserts, assembled
  // by hand. One order was made, bought in, assembled by a crew and shipped; a second one was
  // amended up, has one component made and leaves the inserts to the buyer.
  const isPartition = (spec: SpecInfo) => spec.product.style === "PART_C";
  const kitGroups = [
    ...groupBy(
      pool.filter((spec) => !used.has(spec.customer.code)),
      (spec) => spec.customer.code,
    ).values(),
  ].filter((group) => group.length >= 2);
  const kitGroup = kitGroups.find((group) => group.some(isPartition)) ?? kitGroups[0];
  if (kitGroup) {
    const partition = kitGroup.find(isPartition) ?? kitGroup[1]!;
    const box = kitGroup.find((s) => s !== partition)!;
    const { code: customerCode } = box.customer;
    used.add(customerCode);
    const insert = yield* client.createPart({
      kind: "other",
      partNo: kitPartNos[0]!,
      description: "Moulded pulp insert (bought in)",
      unitCode: "EAC",
      sheetCost: 0.18,
    });
    const { specNo } = yield* client.createSpec({
      customerCode,
      customerRef: `${customerCode.slice(2, 6)}-KIT`,
      description: `${box.product.name} kit with partition and inserts`,
      palletTypeCode: "STD",
      palletQty: 250,
      route: [{ seq: 10, machineCode: "ASSY1", setupMinutes: 15, runSpeed: 300, operators: 3 }],
    });
    yield* client.setSpecComponents({
      specNo,
      components: [
        { componentSpecNo: box.specNo, qtyPerKit: 1 },
        { componentSpecNo: partition.specNo, qtyPerKit: 1, notes: "Drop in after the inserts" },
        { componentPartId: insert.id, qtyPerKit: 2, supplierCode: "ZZWRAPCO", unitCost: 0.18 },
      ],
    });
    const { costs } = yield* client.getSpecKit({ specNo });
    yield* client.setSpecQtyBreaks({
      specNo,
      breaks: [500, 1000].map((quantity) => {
        const cost = costs.find((c) => c.quantity === quantity) ?? costs[0];
        return {
          quantity,
          totalCostPer1000: round2(Math.max(0.5, cost?.totalEach ?? 2) * 1000),
          markupPct: 30,
        };
      }),
    });
    yield* client.setSpecStatus({ specNo, status: "approved" });
    const kit: SpecInfo = { ...box, specNo };
    // Some inserts already in stores: the first order holds them, the rest is bought for it.
    yield* adjustStock(at(daysAgo(40), 10), {
      partId: insert.id,
      quantityDelta: 400,
      reasonCode: "COUNT",
      reasonText: "Inserts left from a sample run",
      locationCode: "STORES",
    });
    /** Make each of `components` a kit job still needs, between two days. */
    const makeComponents = Effect.fn("seed.makeComponents")(function* (
      kitWoNo: number,
      from: IsoDate,
      to: IsoDate,
      components: ReadonlyArray<SpecInfo>,
    ) {
      const progress = (yield* client.getKitProgress({ woNo: kitWoNo }))!;
      for (const component of progress.components) {
        const spec = components.find((s) => s.specNo === component.specNo);
        if (!spec) continue;
        for (const { woNo, quantity } of component.jobs.filter((j) => j.status !== "complete")) {
          yield* client.markJobSheetPrinted({ woNo });
          yield* runJob(woNo, spec, quantity, from, to);
        }
      }
    });

    // Made, bought in, assembled in two lots by the bench crew, and shipped.
    const firstOn = daysAgo(25);
    const first = yield* placeOrder(kit, 500, firstOn, addWorkingDays(firstOn, 14));
    const componentsOn = [addWorkingDays(firstOn, 2), addWorkingDays(firstOn, 5)] as const;
    yield* makeComponents(first.woNo, ...componentsOn, [box, partition]);
    const proposals = (yield* client.listKitPartProposals({})).filter(
      (p) => p.kitWoNo === first.woNo,
    );
    if (proposals.length > 0) {
      const raised = yield* client.raiseKitPartPurchaseOrders({
        lines: proposals.map(({ kitWoNo, partId, supplierCode, quantity }) => ({
          kitWoNo,
          partId,
          supplierCode: supplierCode ?? "ZZWRAPCO",
          // Rounded up to the supplier's cartons of 100; the kits leave the rest free.
          quantity: Math.ceil(quantity / 100) * 100,
        })),
      });
      for (const po of raised) {
        yield* sql`
          UPDATE purchase_orders SET order_date = ${addWorkingDays(firstOn, 1)} WHERE po_no = ${po.poNo}
        `;
        yield* receiveAll(po, addWorkingDays(firstOn, 5), 10);
      }
    }
    for (const [lot, quantity] of [300, 200].entries()) {
      const assembledAt = at(addWorkingDays(firstOn, 7 + lot), 14);
      yield* stamped(
        assembledAt,
        client.assembleKits({
          woNo: first.woNo,
          quantity,
          crewLeadCode: "OP08",
          crewSize: 3 + lot,
          assembledAt,
          pallets: [{ quantity, palletTypeCode: "STD" }],
          notes: lot === 0 ? "First lot; partitions short until the afternoon" : "",
        }),
      );
    }
    yield* ship(first, addWorkingDays(firstOn, 9), { quantity: 500 });

    // Ordered last week and doubled since; the boxes are made, the rest still to come.
    const secondOn = daysAgo(6);
    const second = yield* placeOrder(kit, 500, secondOn, addWorkingDays(secondOn, 10));
    yield* client.amendOrderLine({
      lineId: second.lineId,
      quantity: 1000,
      dueOn: addWorkingDays(secondOn, 14),
      note: "Customer doubled the order for a promotion",
    });
    yield* makeComponents(second.woNo, addWorkingDays(secondOn, 1), yesterday, [box]);
  } else {
    yield* Effect.logWarning("No account with two products to make a kit of");
  }

  // ---- outwork -----------------------------------------------------------------------------

  const supplierCode = "ZZHILLFIN";
  /** Outwork POs and the day each was raised (they are raised today, then dated). */
  const outworkPos = new Map<number, IsoDate>();
  /** An order whose second step an outworker can do, and that step. */
  const outworkOrder = Effect.fn("seed.outworkOrder")(function* (ago: number, breakNo: 0 | 1) {
    const spec = pickSpec(({ product }) => {
      const { route } = styles[product.style];
      return route.length === 2 && outsideProcess[route[1]!] !== undefined;
    });
    const quantity = spec.breaks[breakNo]!;
    const orderDate = daysAgo(ago);
    const order = yield* placeOrder(spec, quantity, orderDate, addWorkingDays(orderDate, 15));
    const job = yield* client.getWorksOrder({ woNo: order.woNo });
    const { id, machineCode } = job.operations[1]!;
    const step = { operationId: id, outsideProcessCode: outsideProcess[machineCode] ?? "OTHER" };
    return { order, quantity, orderDate, step };
  });
  const sendOut = Effect.fn("seed.sendOut")(function* (ago: number) {
    const sent = yield* outworkOrder(ago, 1);
    const { order, quantity, orderDate, step } = sent;
    const po = yield* client.raiseOutworkOrder({
      ...step,
      supplierCode,
      quantity,
      price: round3(Math.max(0.02, order.price * 0.12)),
      dueOn: addWorkingDays(orderDate, 9),
    });
    const nextDay = addWorkingDays(orderDate, 1);
    outworkPos.set(po.poNo, nextDay);
    yield* runJob(order.woNo, order.spec, quantity, nextDay, addWorkingDays(nextDay, 1), {
      firstOnly: true,
    });
    const sentOn = earlierDay(addWorkingDays(orderDate, 3), yesterday);
    yield* client.recordOutworkSend({ poLineId: po.lines[0]!.id, quantity, sentOn });
    return { ...sent, po };
  });

  // Back from the outworker: the step is complete, the job booked to stock and shipped.
  {
    const { order, po, quantity, orderDate } = yield* sendOut(30);
    const backOn = addWorkingDays(orderDate, 8);
    yield* receiveAll(po, backOn, 10);
    const receivedAt = at(backOn, 15);
    yield* stamped(
      receivedAt,
      client.bookToStock({
        woNo: order.woNo,
        quantity,
        pallets: [{ quantity, palletTypeCode: "STD" }],
        receivedAt,
      }),
    );
    yield* ship(order, addWorkingDays(backOn, 1), { quantity });
  }

  // Out at the outworker now, due back this week.
  yield* sendOut(8);

  // A step marked for outwork with no PO yet.
  yield* client.updateJobOperation((yield* outworkOrder(2, 0)).step);

  // A whole order line bought from the outworker: off the plan, received into stock for it.
  {
    const spec = pickSpec();
    const quantity = spec.breaks[0]!;
    const orderDate = daysAgo(3);
    const order = yield* placeOrder(spec, quantity, orderDate, addWorkingDays(orderDate, 12));
    const po = yield* client.raiseLineOrder({
      salesOrderLineId: order.lineId,
      supplierCode,
      quantity,
      price: round3(order.price * 0.7),
      dueOn: addWorkingDays(orderDate, 8),
    });
    outworkPos.set(po.poNo, earlierDay(addWorkingDays(orderDate, 1), today));
  }
  for (const [poNo, orderedOn] of outworkPos) {
    yield* sql`UPDATE purchase_orders SET order_date = ${orderedOn} WHERE po_no = ${poNo}`;
  }
  yield* sql`
    UPDATE outwork_sends s SET created_at = s.sent_on + time '15:00'
    FROM purchase_order_lines l WHERE l.id = s.po_line_id AND l.po_no IN ${sql.in([...outworkPos.keys()])}
  `;

  // ---- a bought-in product, stocked and resold ---------------------------------------------

  const { code: reseller } = pickSpec().customer;
  const edgeItem = yield* approvedItem(
    ctx,
    {
      customerCode: reseller,
      customerRef: `${reseller.slice(2, 6)}-EDGE`,
      description: "Edge protector 2 x 2 x 48 in (bought in)",
      boughtIn: true,
      boughtInType: "receive_to_stock",
      palletTypeCode: "STD",
      palletQty: 1000,
    },
    [
      { quantity: 1000, totalCostPer1000: 420, markupPct: 32 },
      { quantity: 5000, totalCostPer1000: 380, markupPct: 28 },
    ],
  );
  const resaleOrdered = daysAgo(12);
  const resale = yield* client.createOrderFromSpec({
    specNo: edgeItem,
    quantity: 1000,
    orderDate: resaleOrdered,
    dueOn: addWorkingDays(today, 2),
    customerPo: customerPo(random),
  });
  const { partId } = resale.line;
  yield* client.upsertSupplierPartPrice({
    supplierCode: "ZZWRAPCO",
    partId,
    price: 0.38,
    packSize: 100,
    supplierRef: "EP-2248",
  });
  const stocked = yield* client.createPurchaseOrder({
    type: "stocked_product",
    supplierCode: "ZZWRAPCO",
    orderDate: addWorkingDays(resaleOrdered, 1),
    lines: [{ partId, quantity: 2000, dueOn: addWorkingDays(resaleOrdered, 6) }],
  });
  yield* receiveAll(stocked, addWorkingDays(resaleOrdered, 5), 9.5);
  yield* client.createPurchaseOrder({
    type: "stocked_product",
    supplierCode: "ZZWRAPCO",
    orderDate: yesterday,
    notes: "Restock for the next releases",
    lines: [{ partId, quantity: 3000, dueOn: addWorkingDays(today, 8) }],
  });

  // ---- supplier addresses and sundry POs -----------------------------------------------------

  const supplierAddress = (supplierCode: string, name: string, street: string, city: string) =>
    client.createSupplierAddress({
      supplierCode,
      name,
      addressLines: [street],
      city,
      region: "ON",
      country: "CA",
      phone: "",
    });
  yield* supplierAddress("ZZPINEMIL", "Mill No. 2 order desk", "40 Digester Road", "Thunder Ridge");
  yield* supplierAddress("ZZCEDARPL", "Yard collection point", "7 Sawmill Lane", "Cedar Bend");
  const bondfastDepot = yield* supplierAddress(
    "ZZBONDFST",
    "Distribution warehouse",
    "1200 Resin Court",
    "Elmvale Heights",
  );

  const palletsOrdered = daysAgo(20);
  const palletsIn = addWorkingDays(palletsOrdered, 4);
  const pallets = yield* client.createPurchaseOrder({
    type: "sundry",
    supplierCode: "ZZCEDARPL",
    orderDate: palletsOrdered,
    lines: [
      {
        description: "Heat-treated pallets 48 x 40",
        quantity: 150,
        price: 16.5,
        dueOn: palletsIn,
        expenseDepartment: "SHIP",
        expenseCostCentre: "WHSE",
      },
    ],
  });
  yield* client.receiveGoods({
    poNo: pallets.poNo,
    receivedOn: palletsIn,
    lines: [{ poLineId: pallets.lines[0]!.id, quantity: 150 }],
  });
  const maintenance = {
    dueOn: addWorkingDays(today, 6),
    expenseDepartment: "MAINT",
    expenseCostCentre: "FIN",
  };
  yield* client.createPurchaseOrder({
    type: "sundry",
    supplierCode: "ZZBONDFST",
    supplierAddressId: bondfastDepot.id,
    orderDate: daysAgo(2),
    notes: "Maintenance spares for the specialty gluer",
    lines: [
      {
        ...maintenance,
        description: "Glue pot heater element",
        quantity: 2,
        price: 85,
        expenseNominal: "5410",
      },
      { ...maintenance, description: "Hot-melt gun nozzles", quantity: 12, price: 9.5 },
    ],
  });
  // The ink supplier now bills from its US plant, in US dollars.
  yield* client.updateSupplier({ code: "ZZINKWRX", currencyCode: "USD", homeImport: "import" });
  yield* client.createPurchaseOrder({
    type: "sundry",
    supplierCode: "ZZINKWRX",
    orderDate: daysAgo(4),
    exchangeRate: 1.37,
    lines: [
      {
        description: "Colour matching swatch kit",
        quantity: 1,
        price: 240,
        dueOn: addWorkingDays(today, 10),
        expenseDepartment: "PROD",
        expenseCostCentre: "CONV",
      },
    ],
  });

  // ---- a price increase rolled back for one order --------------------------------------------

  const raisedLines = yield* sql`
    SELECT id FROM sales_order_lines
    WHERE price_increase_id = ${ctx.increaseId} AND order_no = (
      SELECT l.order_no
      FROM sales_order_lines l JOIN sales_orders o ON o.order_no = l.order_no
      WHERE l.price_increase_id = ${ctx.increaseId} AND l.status = 'open' AND o.status = 'open'
      ORDER BY o.order_date DESC, o.customer_po DESC, l.order_no DESC LIMIT 1)
  `.pipe(readIds);
  const [firstRaised, ...otherRaised] = raisedLines.map((l) => l.id);
  if (firstRaised !== undefined) {
    yield* client.rollBackOrderLinePrices({
      lineIds: [firstRaised, ...otherRaised],
      reason: "Held at the old price until their contract renews",
    });
  } else {
    yield* Effect.logWarning("No open order line carries the price increase to roll back");
  }

  // ---- empty pallets (docs/empty-pallets.md) ---------------------------------------------
  // The standard pallet is stocked, bought from the pallet maker, counted and topped up with
  // pallets reused from board deliveries. Bookings from here on take pallets off it.
  yield* client.upsertPalletSize({
    code: "STD",
    description: "48 x 40 standard pallet",
    stocked: true,
    supplierCode: "ZZCEDARPL",
    price: 14,
    minStock: 150,
    orderQty: 100,
  });
  yield* client.countEmptyPallets({ code: "STD", count: 120 });
  yield* client.addReusedPallets({ code: "STD", quantity: 12, note: "Board delivery" });

  // ---- order status links for customers -------------------------------------------------------

  const open = yield* sql`
    SELECT DISTINCT ON (customer_code) order_no AS "orderNo", customer_code AS "customerCode"
    FROM sales_orders WHERE customer_code IN ${seeded} AND status = 'open'
    ORDER BY customer_code, order_date DESC, customer_po DESC, order_no DESC
  `.pipe(readOrders);
  /** Dated once every link is made; looked at again about half way since. */
  const links: Array<{ id: number; ago: number }> = [];
  const shareLink = Effect.fn("seed.shareLink")(function* (
    input: Calls["createStatusLink"],
    ago: number,
    views: number,
  ) {
    const { link, token } = yield* client.createStatusLink(input);
    for (let view = 0; view < views; view++) yield* client.countOrderStatusView({ token });
    links.push({ id: link.id, ago });
    return link;
  });
  for (const [i, { orderNo }] of open.slice(0, 4).entries()) {
    const input = { orderNo, ...(i === 1 && { expiresOn: addDays(today, 30) }) };
    // The customer opened the first two.
    const { id } = yield* shareLink(input, 2 + i * 3, i < 2 ? 3 - i : 0);
    if (i === 3) yield* client.revokeStatusLink({ id });
  }
  // One for everything a customer has on order.
  if (open[4]) yield* shareLink({ customerCode: open[4].customerCode as CustomerCode }, 20, 1);
  for (const { id, ago } of links) {
    yield* sql`
      UPDATE status_links
      SET created_at = ${at(addDays(today, -ago), 10)},
          last_viewed_at = CASE WHEN last_viewed_at IS NOT NULL
                                THEN ${at(addDays(today, -Math.floor(ago / 2)), 15)}::timestamptz END,
          revoked_at = CASE WHEN revoked_at IS NOT NULL
                            THEN ${at(addDays(today, -1), 9)}::timestamptz END
      WHERE id = ${id}
    `;
  }

  // ---- proofs of delivery ------------------------------------------------------------------

  const delivered = yield* sql`
    SELECT despatch_no AS "despatchNo", despatch_date::text AS "despatchDate"
    FROM despatch_notes
    WHERE customer_code IN ${seeded} AND status <> 'cancelled'
      AND despatch_date BETWEEN ${addDays(today, -21)} AND ${addDays(today, -2)}
    ORDER BY despatch_date DESC, customer_code,
             (SELECT min(o.customer_po) FROM despatch_lines dl
              JOIN sales_order_lines l ON l.id = dl.sales_order_line_id
              JOIN sales_orders o ON o.order_no = l.order_no
              WHERE dl.despatch_no = despatch_notes.despatch_no),
             despatch_no DESC
    LIMIT 8
  `.pipe(readDespatches);
  for (const { despatchNo, despatchDate } of delivered) {
    const deliveredOn = addDays(despatchDate, 1);
    yield* client.uploadProofOfDelivery({
      despatchNo,
      fileName: `POD-${despatchNo}.pdf`,
      contentType: "application/pdf",
      data: proofPdf([
        "Proof of delivery (made-up seed data)",
        `BOL ${despatchNo}`,
        `Delivered ${deliveredOn}`,
        `Received in good order, signed ${random.pick(["J. Park", "M. Dube", "L. Ortiz"])}`,
      ]),
    });
    const uploaded = { uploaded_at: at(deliveredOn, 11) };
    yield* dated("despatch_proofs", uploaded, ["despatch_no", despatchNo]);
  }

  // ---- the house account: stock items any customer orders -----------------------------------

  // Its own random numbers, so the data before and after it stays as it was.
  const houseRandom = makeRandom(20_270_108);
  const { code, name } = houseAccount;
  const otherHouse = yield* sql`SELECT 1 FROM customers WHERE house_account AND code <> ${code}`;
  if (otherHouse.length > 0) {
    yield* Effect.log("Another account is the house account: no seeded stock items");
    return;
  }
  yield* client.createCustomer({
    code,
    name,
    city: "Hollow Creek",
    region: "ON",
    taxCode: "HST13",
    notes: "Made-up house account: RL's own generic boxes, which any customer can order.",
  });
  yield* client.updateCustomer({ code, houseAccount: true });
  const [stockItem] = yield* Effect.forEach(houseAccount.products, ({ name, size: [l, w, d] }) =>
    approvedItem(
      ctx,
      {
        customerCode: code,
        description: name,
        length16ths: sixteenths(l),
        width16ths: sixteenths(w),
        depth16ths: sixteenths(d),
        palletTypeCode: "STD",
        palletQty: 250,
      },
      [
        { quantity: 250, totalCostPer1000: 610, markupPct: 35 },
        { quantity: 1000, totalCostPer1000: 540, markupPct: 30 },
      ],
    ),
  );
  // Two steady customers order the first stock item: one from stock, one made for them.
  const [buyer, otherBuyer] = new Set(pool.map((spec) => spec.customer.code));
  const stockItemOrdered = daysAgo(6);
  const fromStock = yield* client.createOrderFromSpec({
    specNo: stockItem!,
    customerCode: buyer!,
    quantity: 250,
    orderType: "sales_only",
    orderDate: stockItemOrdered,
    dueOn: addWorkingDays(today, 3),
    customerPo: customerPo(houseRandom),
  });
  yield* adjustStock(at(addWorkingDays(stockItemOrdered, -2), 15), {
    partId: fromStock.line.partId,
    quantityDelta: 1500,
    reasonCode: "COUNT",
    reasonText: "Stock items counted in",
    locationCode: "FGBAY",
    palletTypeCode: "STD",
  });
  yield* client.createOrderFromSpec({
    specNo: stockItem!,
    customerCode: otherBuyer!,
    quantity: 1000,
    orderDate: today,
    dueOn: addWorkingDays(today, 12),
    customerPo: customerPo(houseRandom),
  });
});

/**
 * Quote CRM (win ratings, a completed follow-up, potential values, a lost reason) and two
 * stocktakes, one posted three weeks ago and one being counted. Runs last, once the quotes
 * exist and no more stock moves.
 */
export const seedLateFeatures = Effect.fn("seed.lateFeatures")(function* (ctx: FeatureContext) {
  const { sql, client, random, today, stamped, dated, specs } = ctx;
  const seeded = sql.in(customerCodes);

  yield* Effect.log("Quote CRM and stocktakes");

  // ---- quote CRM ---------------------------------------------------------------------------

  const sent = yield* sql`
    SELECT quote_no AS "quoteNo" FROM quotes
    WHERE customer_code IN ${seeded} AND status = 'sent' ORDER BY quote_no
  `.pipe(readQuotes);
  for (const [i, { quoteNo }] of sent.entries()) {
    yield* client.rateQuote({ quoteNo, winRatingPct: ([75, 50, 20, 66] as const)[i % 4]! });
  }
  const [followUp] = yield* sql`
    SELECT id FROM crm_tasks
    WHERE customer_code IN ${seeded} AND quote_id IS NOT NULL AND completed_at IS NULL
    ORDER BY id LIMIT 1
  `.pipe(readIds);
  if (followUp) {
    yield* client.completeCrmTask({
      id: followUp.id,
      completionNote: "Buyer is comparing two quotes; decision next week",
      followUp: {
        taskTypeCode: "T1",
        dueOn: weekdayOnOrAfter(addDays(today, 7)),
        notes: "Call back for the decision",
      },
    });
  }
  const quoted = specs.filter(
    (s) => s.product.quote === "pending" || s.product.quote === "unapproved",
  );
  for (const { specNo } of quoted) {
    yield* client.setSpecPotentialValue({ specNo, potentialValue: random.int(12, 120) * 500 });
  }
  const lost = quoted.find((s) => s.product.quote === "unapproved");
  if (lost) {
    yield* client.setSpecStatus({
      specNo: lost.specNo,
      status: "dead",
      lostReasonCode: "COMPETITOR",
    });
  }

  // ---- stocktakes ------------------------------------------------------------------------------

  // Board and consumables in the warehouse, counted and posted three weeks ago. Only the
  // seed's own parts are counted (a shared dev database may hold test parts there too).
  const countDay = weekdayOnOrBefore(addDays(today, -21));
  const { id: stocktakeId, lines } = yield* client.createStocktake({
    description: "Warehouse board and consumables count",
    scope: "material",
    locationCode: "WHSE",
  });
  const seedParts = yield* sql`
    SELECT id FROM parts
    WHERE part_no IN ${sql.in(sundryPartNos)}
       OR (kind = 'board' AND material_id IN (SELECT id FROM materials
                                             WHERE grade IN ${sql.in(materialGrades)}))
  `.pipe(readIds);
  const ours = new Set(seedParts.map((row) => row.id));
  const stores = lines.filter((l) => ours.has(l.partId));
  for (const { id: lineId, currentQty } of stores) {
    const counted = random.chance(0.6)
      ? currentQty
      : Math.max(0, Math.round(currentQty * random.between(0.94, 1.04)));
    // Counted in two lots now and then: each pallet or shelf as it goes.
    const firstLot = counted > 10 && random.chance(0.3) ? Math.floor(counted / 2) : counted;
    yield* client.recordStocktakeCount({ stocktakeId, lineId, quantity: firstLot });
    if (firstLot < counted) {
      yield* client.recordStocktakeCount({
        stocktakeId,
        lineId,
        quantity: counted - firstLot,
        ifCounted: "add",
      });
    }
  }
  const postedAt = at(countDay, 16);
  yield* stamped(postedAt, client.postStocktake({ id: stocktakeId }));
  const times = { frozen_at: at(countDay, 7), posted_at: postedAt };
  yield* dated("stocktakes", times, ["id", stocktakeId]);
  yield* sql`
    UPDATE stocktake_counts c
    SET counted_at = ${at(countDay, 8)} + (c.id % 360) * interval '1 minute'
    FROM stocktake_lines l WHERE l.id = c.line_id AND l.stocktake_id = ${stocktakeId}
  `;

  // One customer's finished stock, being counted today.
  const [big] = specs
    .filter(steady)
    .map((s) => s.customer)
    .sort((a, b) => b.volume - a.volume);
  if (big) {
    const finished = yield* client.createStocktake({
      description: `${big.name} finished goods`,
      scope: "finished",
      customerCode: big.code,
    });
    for (const { id: lineId, currentQty } of finished.lines) {
      if (!random.chance(0.65)) continue;
      const quantity = random.chance(0.75)
        ? currentQty
        : Math.max(0, currentQty - random.int(1, 3) * 25);
      yield* client.recordStocktakeCount({ stocktakeId: finished.id, lineId, quantity });
    }
  }

  // ---- pallets handed back, and a return for accounts to credit ---------------------------------

  // Shipments of the last month that are on no trip: two were picked up by customers who gave
  // empty pallets back, and part of a third came back faulty. All wait for accounts.
  const shipped = yield* sql`
    SELECT despatch_no AS "despatchNo", despatch_date::text AS "despatchDate"
    FROM despatch_notes d
    WHERE customer_code IN ${seeded} AND status = 'confirmed'
      AND despatch_date BETWEEN ${addDays(today, -30)} AND ${addDays(today, -4)}
      AND NOT EXISTS (SELECT 1 FROM trip_stops t WHERE t.despatch_no = d.despatch_no)
      AND NOT EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = d.despatch_no)
    ORDER BY despatch_date DESC, despatch_no DESC LIMIT 3
  `.pipe(readDespatches);
  for (const [i, { despatchNo, despatchDate }] of shipped.slice(0, 2).entries()) {
    yield* sql`
      UPDATE despatch_notes SET delivery_method = 'pickup' WHERE despatch_no = ${despatchNo}
    `;
    yield* client.recordDeliveryWithoutTrip({
      despatchNo,
      outcome: "delivered",
      receiverName: ["J. Park", "L. Ortiz"][i]!,
      note: "",
      shortLines: [],
      emptyPallets: [{ code: "STD", quantity: [14, 6][i]! }],
      capturedAt: at(despatchDate, 14),
      idempotencyKey: `seed-pallets-${despatchNo}`,
    });
  }
  const faulty = shipped[2];
  if (faulty) {
    const { despatchNo, despatchDate } = faulty;
    const [line] = (yield* client.getDespatch({ despatchNo })).lines;
    yield* client.recordCustomerReturn({
      despatchNo,
      reason: "quality",
      notes: "Glue seam opened on part of the load",
      returnedOn: addDays(despatchDate, 2),
      lines: [
        {
          despatchLineId: line!.id,
          quantity: Math.max(1, Math.round(line!.quantity * 0.1)),
          disposition: "scrap",
        },
      ],
    });
  }

  // ---- shop-floor timers ----------------------------------------------------------------------

  // Tablets on three machines: one ran setup and is now running the job, one ran part of a
  // job and stands with a fault, one is just setting up. Skipped on a machine already timing.
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
  let timed = 0;
  for (const [machineCode, [operatorCode]] of machineCrews) {
    if (timed >= 3) break;
    const floor = yield* client.floorMachine({ machineCode });
    const job = floor.jobs.find(
      (j) =>
        !j.boardMissing &&
        !j.kitJob &&
        !j.handWork &&
        j.previousMachineCode === null &&
        j.remainingQty > 0,
    );
    if (floor.timer !== null || !job) continue;
    const { operationId, remainingQty } = job;
    const start = (kind: "setup" | "run", startedAt: Date) =>
      client
        .startTimer({ machineCode, operationId, kind, operatorCode: operatorCode! })
        .pipe(Effect.flatMap((t) => client.updateTimer({ timerId: t.id, startedAt })));
    if (timed === 0) {
      const setup = yield* start("setup", minutesAgo(95));
      yield* client.stopTimer({
        timerId: setup.id,
        stoppedAt: minutesAgo(55),
        next: { kind: "run" },
      });
    } else if (timed === 1) {
      const run = yield* start("run", minutesAgo(160));
      yield* client.stopTimer({
        timerId: run.id,
        goodQty: Math.max(1, Math.round(remainingQty * 0.4)),
        scrapQty: Math.round(remainingQty * 0.01),
        completeOperation: false,
        stoppedAt: minutesAgo(25),
        next: { kind: "down", downtimeReasonCode: "MACHINE" },
      });
    } else {
      yield* start("setup", minutesAgo(12));
    }
    timed++;
  }

  yield* Effect.log(
    `Features: ${sent.length} quotes rated, ${quoted.length} items valued, ` +
      `stocktake ${stocktakeId} posted (${stores.length} lines)` +
      (big ? `, one counting for ${big.code}` : "") +
      `, timers on ${timed} machines`,
  );
});
