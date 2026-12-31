import { type CustomerCode, type IsoDate, RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  addDays,
  addWorkingDays,
  at,
  customerCodes,
  HAULIERS,
  houseAccount,
  kitPartNos,
  machineCrews,
  makeRandom,
  materialGrades,
  type Random,
  styles,
  sundryPartNos,
  weekdayOnOrAfter,
  weekdayOnOrBefore,
} from "./catalogue.ts";
import type { SpecInfo } from "./load.ts";

/**
 * The features that sit on top of the year's trading (loaded by `load.ts`): call-off
 * schedules, outwork and bought-in products, sundry and stocked-product POs, customer order
 * status links, a price roll-back, proofs of delivery, quote CRM and stocktakes. All through
 * the RPC handlers, signed in as the seed user, with dates relative to today.
 */

const iso = (day: string) => day as IsoDate;
const account = (code: string) => code as CustomerCode;
const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const earlier = (a: string, b: string) => (a < b ? a : b);

const decodeOrders = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ orderNo: Schema.Int, customerCode: Schema.String })),
);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeDespatches = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ despatchNo: Schema.Int, despatchDate: Schema.String })),
);
const decodeQuotes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ quoteNo: Schema.Int })),
);

export interface FeatureContext {
  readonly random: Random;
  readonly today: string;
  readonly yesterday: string;
  readonly specs: ReadonlyArray<SpecInfo>;
  /** Book a job's operations between two days (see `load.ts`); returns the quantity made. */
  readonly runJob: (
    woNo: number,
    spec: SpecInfo,
    quantity: number,
    from: string,
    to: string,
    options: { readonly only?: "first"; readonly complete: boolean },
  ) => Effect.Effect<number>;
  /** Run an effect, then date the stock movements it wrote. */
  readonly stamped: <A, E, R>(when: Date, effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
  /** The customer price increase applied before the year's orders. */
  readonly increaseId: number;
}

/** A product of a steady account: ordered all year, not lapsed, on stop or a quote. */
const steady = (spec: SpecInfo) =>
  spec.product.quote === undefined &&
  spec.customer.volume > 0 &&
  spec.customer.endDay === undefined &&
  spec.customer.startDay === undefined &&
  !spec.customer.finalCreditStatus &&
  !spec.customer.inactive &&
  spec.product.introDay === undefined;

const route = (spec: SpecInfo) => styles.find((s) => s.key === spec.product.style)!.route;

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

/**
 * Call-off schedules, outwork, bought-in products, sundry and stocked-product POs, supplier
 * addresses, order status links, a price roll-back and proofs of delivery. Runs after the
 * year's orders and before the invoice runs, so its despatches are invoiced with the rest.
 */
export const seedOrderFeatures = Effect.fn("seed.orderFeatures")(function* (ctx: FeatureContext) {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const { random, today, yesterday, runJob, stamped } = ctx;
  const seeded = sql.in(customerCodes);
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
    orderDate: string,
    dueOn: string,
  ) {
    const created = yield* client.createOrderFromSpec({
      specNo: spec.specNo,
      quantity,
      orderDate: iso(orderDate),
      dueOn: iso(dueOn),
      customerPo: `PO${random.int(10000, 99999)}`,
    });
    if (created.line.worksOrderNo !== null) {
      yield* client.markJobSheetPrinted({ woNo: created.line.worksOrderNo });
    }
    return {
      orderNo: created.order.orderNo,
      customerPo: created.order.customerPo,
      deliveryAddressId: created.order.deliveryAddressId,
      lineId: created.line.id,
      partId: created.line.partId,
      price: created.line.price ?? 0,
      woNo: created.line.worksOrderNo,
    };
  });
  type Placed = Effect.Success<ReturnType<typeof placeOrder>>;

  const ship = (
    spec: SpecInfo,
    order: Placed,
    day: string,
    lines: ReadonlyArray<{ quantity: number; callOffId?: number }>,
  ) =>
    stamped(
      at(day, 13.5),
      client.createDespatch({
        customerCode: account(spec.customer.code),
        ...(order.deliveryAddressId === null ? {} : { deliveryAddressId: order.deliveryAddressId }),
        despatchDate: iso(day),
        haulier: spec.customer.delivery === "PICKUP" ? "Customer pickup" : HAULIERS[1]!,
        lines: lines.map((l) => ({
          salesOrderLineId: order.lineId,
          quantity: l.quantity,
          ...(l.callOffId === undefined ? {} : { callOffId: l.callOffId }),
        })),
      }),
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
    const orderDate = weekdayOnOrBefore(addDays(today, -plan.orderedDaysAgo));
    const order = yield* placeOrder(spec, quantity, orderDate, days[days.length - 1]!);
    // The job makes the whole blanket up front; the stock waits for each call-off.
    yield* runJob(
      order.woNo!,
      spec,
      quantity,
      addWorkingDays(orderDate, 2),
      addWorkingDays(orderDate, 6),
      { complete: true },
    );
    const each = Math.floor(quantity / days.length / 50) * 50;
    const schedule = yield* client.setCallOffs({
      lineId: order.lineId,
      callOffs: days.map((day, i) => ({
        dueOn: iso(day),
        quantity: i === days.length - 1 ? quantity - each * (days.length - 1) : each,
        reference: `${order.customerPo}-R${i + 1}`,
      })),
    });
    for (const callOff of schedule.callOffs.slice(0, plan.shipped)) {
      yield* ship(spec, order, callOff.dueOn, [
        { quantity: callOff.quantity, callOffId: callOff.id },
      ]);
    }
  }

  // ---- kits --------------------------------------------------------------------------------

  // A customer's box and partition sold as one kit with two bought-in pulp inserts, assembled
  // by hand. One order was made, bought in, assembled by a crew and shipped; a second one was
  // amended up, has one component made and leaves the inserts to the buyer.
  const kitAccounts = new Map<string, Array<SpecInfo>>();
  for (const spec of pool) {
    if (used.has(spec.customer.code)) continue;
    kitAccounts.set(spec.customer.code, [...(kitAccounts.get(spec.customer.code) ?? []), spec]);
  }
  const kitGroups = [...kitAccounts.values()].filter((g) => g.length >= 2);
  const kitGroup =
    kitGroups.find((g) => g.some((s) => s.product.style === "PART_C")) ?? kitGroups[0];
  if (kitGroup) {
    const partition = kitGroup.find((s) => s.product.style === "PART_C") ?? kitGroup[1]!;
    const box = kitGroup.find((s) => s !== partition)!;
    const kitCustomer = box.customer;
    used.add(kitCustomer.code);
    const insert = yield* client.createPart({
      kind: "other",
      partNo: kitPartNos[0]!,
      description: "Moulded pulp insert (bought in)",
      unitCode: "EAC",
      sheetCost: 0.18,
    });
    const kitSpec = yield* client.createSpec({
      customerCode: kitCustomer.code,
      customerRef: `${kitCustomer.code.slice(2, 6)}-KIT`,
      description: `${box.product.name} kit with partition and inserts`,
      palletTypeCode: "STD",
      palletQty: 250,
      route: [{ seq: 10, machineCode: "ASSY1", setupMinutes: 15, runSpeed: 300, operators: 3 }],
    });
    yield* client.setSpecComponents({
      specNo: kitSpec.specNo,
      components: [
        { componentSpecNo: box.specNo, qtyPerKit: 1 },
        { componentSpecNo: partition.specNo, qtyPerKit: 1, notes: "Drop in after the inserts" },
        { componentPartId: insert.id, qtyPerKit: 2, supplierCode: "ZZWRAPCO", unitCost: 0.18 },
      ],
    });
    const costing = yield* client.getSpecKit({ specNo: kitSpec.specNo });
    yield* client.setSpecQtyBreaks({
      specNo: kitSpec.specNo,
      breaks: [500, 1000].map((quantity) => {
        const cost = costing.costs.find((c) => c.quantity === quantity) ?? costing.costs[0];
        return {
          quantity,
          totalCostPer1000: round2(Math.max(0.5, cost?.totalEach ?? 2) * 1000),
          markupPct: 30,
        };
      }),
    });
    yield* client.setSpecStatus({ specNo: kitSpec.specNo, status: "approved" });
    const kitInfo: SpecInfo = { ...box, specNo: kitSpec.specNo };
    const componentSpecs = new Map([
      [box.specNo, box],
      [partition.specNo, partition],
    ]);
    // Some inserts already in stores: the first order holds them, the rest is bought for it.
    yield* stamped(
      at(weekdayOnOrBefore(addDays(today, -40)), 10),
      client.adjustStock({
        confirmSharedStock: true,
        partId: insert.id,
        quantityDelta: 400,
        reasonCode: "COUNT",
        reasonText: "Inserts left from a sample run",
        locationCode: "STORES",
      }),
    );
    /** Make every component still to make for a kit job, between two days. */
    const makeComponents = Effect.fn("seed.makeComponents")(function* (
      kitWoNo: number,
      from: string,
      to: string,
      only?: string,
    ) {
      const progress = (yield* client.getKitProgress({ woNo: kitWoNo }))!;
      for (const component of progress.components) {
        const spec = component.specNo === null ? undefined : componentSpecs.get(component.specNo);
        if (!spec || (only !== undefined && component.specNo !== only)) continue;
        for (const job of component.jobs.filter((j) => j.status !== "complete")) {
          yield* client.markJobSheetPrinted({ woNo: job.woNo });
          yield* runJob(job.woNo, spec, job.quantity, from, to, { complete: true });
        }
      }
    });

    // Made, bought in, assembled in two lots by the bench crew, and shipped.
    const firstOn = weekdayOnOrBefore(addDays(today, -25));
    const first = yield* placeOrder(kitInfo, 500, firstOn, addWorkingDays(firstOn, 14));
    yield* makeComponents(first.woNo!, addWorkingDays(firstOn, 2), addWorkingDays(firstOn, 5));
    const proposals = (yield* client.listKitPartProposals({})).filter(
      (p) => p.kitWoNo === first.woNo,
    );
    if (proposals.length > 0) {
      const raised = yield* client.raiseKitPartPurchaseOrders({
        lines: proposals.map((p) => ({
          kitWoNo: p.kitWoNo,
          partId: p.partId,
          supplierCode: p.supplierCode ?? "ZZWRAPCO",
          // Rounded up to the supplier's cartons of 100; the kits leave the rest free.
          quantity: Math.ceil(p.quantity / 100) * 100,
        })),
      });
      const insertsIn = addWorkingDays(firstOn, 5);
      for (const po of raised) {
        yield* sql`
          UPDATE purchase_orders SET order_date = ${addWorkingDays(firstOn, 1)} WHERE po_no = ${po.poNo}
        `.pipe(Effect.orDie);
        yield* stamped(
          at(insertsIn, 10),
          client.receiveGoods({
            poNo: po.poNo,
            receivedOn: iso(insertsIn),
            supplierAdviceNo: `ADV-${random.int(100000, 999999)}`,
            lines: po.lines.map((l) => ({ poLineId: l.id, quantity: l.quantity })),
          }),
        );
      }
    }
    for (const [lot, quantity] of [300, 200].entries()) {
      const assembledOn = addWorkingDays(firstOn, 7 + lot);
      yield* stamped(
        at(assembledOn, 14),
        client.assembleKits({
          woNo: first.woNo!,
          quantity,
          crewLeadCode: "OP08",
          crewSize: 3 + lot,
          assembledAt: at(assembledOn, 14),
          pallets: [{ quantity, palletTypeCode: "STD" }],
          notes: lot === 0 ? "First lot; partitions short until the afternoon" : "",
        }),
      );
    }
    yield* ship(kitInfo, first, addWorkingDays(firstOn, 9), [{ quantity: 500 }]);

    // Ordered last week and doubled since; the boxes are made, the rest still to come.
    const secondOn = weekdayOnOrBefore(addDays(today, -6));
    const second = yield* placeOrder(kitInfo, 500, secondOn, addWorkingDays(secondOn, 10));
    yield* client.amendOrderLine({
      lineId: second.lineId,
      quantity: 1000,
      dueOn: iso(addWorkingDays(secondOn, 14)),
      note: "Customer doubled the order for a promotion",
    });
    yield* makeComponents(second.woNo!, addWorkingDays(secondOn, 1), yesterday, box.specNo);
  } else {
    yield* Effect.logWarning("No account with two products to make a kit of");
  }

  // ---- outwork -----------------------------------------------------------------------------

  const outworker = "ZZHILLFIN";
  const twoStep = (spec: SpecInfo) => {
    const steps = route(spec);
    return steps.length === 2 && outsideProcess[steps[1]!] !== undefined;
  };
  /** Outwork POs and the day each was raised (they are raised today, then dated). */
  const outworkPos = new Map<number, string>();
  const sendOut = Effect.fn("seed.sendOut")(function* (daysAgo: number) {
    const spec = pickSpec(twoStep);
    const quantity = spec.breaks[1]!;
    const orderDate = weekdayOnOrBefore(addDays(today, -daysAgo));
    const order = yield* placeOrder(spec, quantity, orderDate, addWorkingDays(orderDate, 15));
    const job = yield* client.getWorksOrder({ woNo: order.woNo! });
    const step = job.operations[1]!;
    const po = yield* client.raiseOutworkOrder({
      operationId: step.id,
      outsideProcessCode: outsideProcess[step.machineCode] ?? "OTHER",
      supplierCode: outworker,
      quantity,
      price: round3(Math.max(0.02, order.price * 0.12)),
      dueOn: iso(addWorkingDays(orderDate, 9)),
    });
    outworkPos.set(po.poNo, addWorkingDays(orderDate, 1));
    yield* runJob(
      order.woNo!,
      spec,
      quantity,
      addWorkingDays(orderDate, 1),
      addWorkingDays(orderDate, 2),
      { only: "first", complete: false },
    );
    const sentOn = earlier(addWorkingDays(orderDate, 3), yesterday);
    yield* client.recordOutworkSend({ poLineId: po.lines[0]!.id, quantity, sentOn: iso(sentOn) });
    return { spec, order, po, quantity, orderDate };
  });

  // Back from the outworker: the step is complete, the job booked to stock and shipped.
  const back = yield* sendOut(30);
  const backOn = addWorkingDays(back.orderDate, 8);
  yield* stamped(
    at(backOn, 10),
    client.receiveGoods({
      poNo: back.po.poNo,
      receivedOn: iso(backOn),
      supplierAdviceNo: `ADV-${random.int(100000, 999999)}`,
      lines: [{ poLineId: back.po.lines[0]!.id, quantity: back.quantity }],
    }),
  );
  yield* stamped(
    at(backOn, 15),
    client.bookToStock({
      woNo: back.order.woNo!,
      quantity: back.quantity,
      pallets: [{ quantity: back.quantity, palletTypeCode: "STD" }],
      receivedAt: at(backOn, 15),
    }),
  );
  yield* ship(back.spec, back.order, addWorkingDays(backOn, 1), [{ quantity: back.quantity }]);

  // Out at the outworker now, due back this week.
  yield* sendOut(8);

  // A step marked for outwork with no PO yet.
  {
    const spec = pickSpec(twoStep);
    const orderDate = weekdayOnOrBefore(addDays(today, -2));
    const order = yield* placeOrder(
      spec,
      spec.breaks[0]!,
      orderDate,
      addWorkingDays(orderDate, 15),
    );
    const job = yield* client.getWorksOrder({ woNo: order.woNo! });
    const step = job.operations[1]!;
    yield* client.updateJobOperation({
      operationId: step.id,
      outsideProcessCode: outsideProcess[step.machineCode] ?? "OTHER",
    });
  }

  // A whole order line bought from the outworker: off the plan, received into stock for it.
  {
    const spec = pickSpec();
    const orderDate = weekdayOnOrBefore(addDays(today, -3));
    const order = yield* placeOrder(
      spec,
      spec.breaks[0]!,
      orderDate,
      addWorkingDays(orderDate, 12),
    );
    const po = yield* client.raiseLineOrder({
      salesOrderLineId: order.lineId,
      supplierCode: outworker,
      quantity: spec.breaks[0]!,
      price: round3(order.price * 0.7),
      dueOn: iso(addWorkingDays(orderDate, 8)),
    });
    outworkPos.set(po.poNo, earlier(addWorkingDays(orderDate, 1), today));
  }
  for (const [poNo, orderedOn] of outworkPos) {
    yield* sql`UPDATE purchase_orders SET order_date = ${orderedOn} WHERE po_no = ${poNo}`.pipe(
      Effect.orDie,
    );
  }
  yield* sql`
    UPDATE outwork_sends s SET created_at = s.sent_on + time '15:00'
    FROM purchase_order_lines l WHERE l.id = s.po_line_id AND l.po_no IN ${sql.in([...outworkPos.keys()])}
  `.pipe(Effect.orDie);

  // ---- a bought-in product, stocked and resold ---------------------------------------------

  const resale = pickSpec();
  const reseller = resale.customer;
  const boughtIn = yield* client.createSpec({
    customerCode: reseller.code,
    customerRef: `${reseller.code.slice(2, 6)}-EDGE`,
    description: "Edge protector 2 x 2 x 48 in (bought in)",
    boughtIn: true,
    boughtInType: "receive_to_stock",
    palletTypeCode: "STD",
    palletQty: 1000,
  });
  yield* client.setSpecQtyBreaks({
    specNo: boughtIn.specNo,
    breaks: [
      { quantity: 1000, totalCostPer1000: 420, markupPct: 32 },
      { quantity: 5000, totalCostPer1000: 380, markupPct: 28 },
    ],
  });
  yield* client.setSpecStatus({ specNo: boughtIn.specNo, status: "approved" });
  const resaleOrdered = weekdayOnOrBefore(addDays(today, -12));
  const resaleOrder = yield* client.createOrderFromSpec({
    specNo: boughtIn.specNo,
    quantity: 1000,
    orderDate: iso(resaleOrdered),
    dueOn: iso(addWorkingDays(today, 2)),
    customerPo: `PO${random.int(10000, 99999)}`,
  });
  const edgePart = resaleOrder.line.partId;
  yield* client.upsertSupplierPartPrice({
    supplierCode: "ZZWRAPCO",
    partId: edgePart,
    price: 0.38,
    packSize: 100,
    supplierRef: "EP-2248",
  });
  const stocked = yield* client.createPurchaseOrder({
    type: "stocked_product",
    supplierCode: "ZZWRAPCO",
    orderDate: iso(addWorkingDays(resaleOrdered, 1)),
    lines: [{ partId: edgePart, quantity: 2000, dueOn: iso(addWorkingDays(resaleOrdered, 6)) }],
  });
  const stockedIn = addWorkingDays(resaleOrdered, 5);
  yield* stamped(
    at(stockedIn, 9.5),
    client.receiveGoods({
      poNo: stocked.poNo,
      receivedOn: iso(stockedIn),
      supplierAdviceNo: `ADV-${random.int(100000, 999999)}`,
      lines: [
        {
          poLineId: stocked.lines[0]!.id,
          quantity: 2000,
          pallets: [{ quantity: 1000 }, { quantity: 1000 }],
        },
      ],
    }),
  );
  yield* client.createPurchaseOrder({
    type: "stocked_product",
    supplierCode: "ZZWRAPCO",
    orderDate: iso(yesterday),
    notes: "Restock for the next releases",
    lines: [{ partId: edgePart, quantity: 3000, dueOn: iso(addWorkingDays(today, 8)) }],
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

  const palletsOrdered = weekdayOnOrBefore(addDays(today, -20));
  const pallets = yield* client.createPurchaseOrder({
    type: "sundry",
    supplierCode: "ZZCEDARPL",
    orderDate: iso(palletsOrdered),
    lines: [
      {
        description: "Heat-treated pallets 48 x 40",
        quantity: 150,
        price: 16.5,
        dueOn: iso(addWorkingDays(palletsOrdered, 4)),
        expenseDepartment: "SHIP",
        expenseCostCentre: "WHSE",
      },
    ],
  });
  yield* client.receiveGoods({
    poNo: pallets.poNo,
    receivedOn: iso(addWorkingDays(palletsOrdered, 4)),
    lines: [{ poLineId: pallets.lines[0]!.id, quantity: 150 }],
  });
  yield* client.createPurchaseOrder({
    type: "sundry",
    supplierCode: "ZZBONDFST",
    supplierAddressId: bondfastDepot.id,
    orderDate: iso(weekdayOnOrBefore(addDays(today, -2))),
    notes: "Maintenance spares for the specialty gluer",
    lines: [
      {
        description: "Glue pot heater element",
        quantity: 2,
        price: 85,
        dueOn: iso(addWorkingDays(today, 6)),
        expenseDepartment: "MAINT",
        expenseCostCentre: "FIN",
        expenseNominal: "5410",
      },
      {
        description: "Hot-melt gun nozzles",
        quantity: 12,
        price: 9.5,
        dueOn: iso(addWorkingDays(today, 6)),
        expenseDepartment: "MAINT",
        expenseCostCentre: "FIN",
      },
    ],
  });
  // The ink supplier now bills from its US plant, in US dollars.
  yield* client.updateSupplier({ code: "ZZINKWRX", currencyCode: "USD", homeImport: "import" });
  yield* client.createPurchaseOrder({
    type: "sundry",
    supplierCode: "ZZINKWRX",
    orderDate: iso(weekdayOnOrBefore(addDays(today, -4))),
    exchangeRate: 1.37,
    lines: [
      {
        description: "Colour matching swatch kit",
        quantity: 1,
        price: 240,
        dueOn: iso(addWorkingDays(today, 10)),
        expenseDepartment: "PROD",
        expenseCostCentre: "CONV",
      },
    ],
  });

  // ---- a price increase rolled back for one order --------------------------------------------

  const increased = yield* sql`
    SELECT l.order_no AS "orderNo", o.customer_code AS "customerCode"
    FROM sales_order_lines l JOIN sales_orders o ON o.order_no = l.order_no
    WHERE l.price_increase_id = ${ctx.increaseId} AND l.status = 'open' AND o.status = 'open'
    ORDER BY o.order_date DESC, o.customer_po DESC, l.order_no DESC LIMIT 1
  `.pipe(Effect.flatMap(decodeOrders), Effect.orDie);
  if (increased[0]) {
    const lines = yield* sql`
      SELECT id FROM sales_order_lines
      WHERE order_no = ${increased[0].orderNo} AND price_increase_id = ${ctx.increaseId}
    `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
    const [first, ...rest] = lines.map((l) => l.id);
    yield* client.rollBackOrderLinePrices({
      lineIds: [first!, ...rest],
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
  `.pipe(Effect.flatMap(decodeOrders), Effect.orDie);
  const links: Array<{ id: number; daysAgo: number }> = [];
  for (const [i, order] of open.slice(0, 4).entries()) {
    const created = yield* client.createStatusLink({
      orderNo: order.orderNo,
      ...(i === 1 ? { expiresOn: iso(addDays(today, 30)) } : {}),
    });
    links.push({ id: created.link.id, daysAgo: 2 + i * 3 });
    // The customer opened the first two.
    for (let view = 0; view < (i < 2 ? 3 - i : 0); view++) {
      yield* client.countOrderStatusView({ token: created.token });
    }
    if (i === 3) yield* client.revokeStatusLink({ id: created.link.id });
  }
  const wholeAccount = open[4];
  if (wholeAccount) {
    const created = yield* client.createStatusLink({
      customerCode: account(wholeAccount.customerCode),
    });
    yield* client.countOrderStatusView({ token: created.token });
    links.push({ id: created.link.id, daysAgo: 20 });
  }
  for (const link of links) {
    yield* sql`
      UPDATE status_links
      SET created_at = ${at(addDays(today, -link.daysAgo), 10)},
          last_viewed_at = CASE WHEN last_viewed_at IS NULL THEN NULL
                                ELSE ${at(addDays(today, -Math.floor(link.daysAgo / 2)), 15)} END,
          revoked_at = CASE WHEN revoked_at IS NULL THEN NULL
                            ELSE ${at(addDays(today, -1), 9)} END
      WHERE id = ${link.id}
    `.pipe(Effect.orDie);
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
  `.pipe(Effect.flatMap(decodeDespatches), Effect.orDie);
  for (const note of delivered) {
    yield* client.uploadProofOfDelivery({
      despatchNo: note.despatchNo,
      fileName: `POD-${note.despatchNo}.pdf`,
      contentType: "application/pdf",
      data: proofPdf([
        "Proof of delivery (made-up seed data)",
        `BOL ${note.despatchNo}`,
        `Delivered ${addDays(note.despatchDate, 1)}`,
        `Received in good order, signed ${random.pick(["J. Park", "M. Dube", "L. Ortiz"])}`,
      ]),
    });
    yield* sql`
      UPDATE despatch_proofs SET uploaded_at = ${at(addDays(note.despatchDate, 1), 11)}
      WHERE despatch_no = ${note.despatchNo}
    `.pipe(Effect.orDie);
  }

  // ---- the house account: stock items any customer orders -----------------------------------

  // Its own random numbers, so the data before and after it stays as it was.
  const houseRandom = makeRandom(20_270_108);
  const otherHouse = yield* sql`
    SELECT code FROM customers WHERE house_account AND code <> ${houseAccount.code}
  `.pipe(Effect.orDie);
  if (otherHouse.length > 0) {
    yield* Effect.log("Another account is the house account: no seeded stock items");
    return;
  }
  yield* client.createCustomer({
    code: account(houseAccount.code),
    name: houseAccount.name,
    city: "Hollow Creek",
    region: "ON",
    taxCode: "HST13",
    notes: "Made-up house account: RL's own generic boxes, which any customer can order.",
  });
  yield* client.updateCustomer({ code: account(houseAccount.code), houseAccount: true });
  const stockItems = yield* Effect.forEach(houseAccount.products, (product) =>
    Effect.gen(function* () {
      const [l, w, d] = product.size;
      const { specNo } = yield* client.createSpec({
        customerCode: houseAccount.code,
        description: product.name,
        length16ths: Math.round(l * 16),
        width16ths: Math.round(w * 16),
        depth16ths: Math.round(d * 16),
        palletTypeCode: "STD",
        palletQty: 250,
      });
      yield* client.setSpecQtyBreaks({
        specNo,
        breaks: [
          { quantity: 250, totalCostPer1000: 610, markupPct: 35 },
          { quantity: 1000, totalCostPer1000: 540, markupPct: 30 },
        ],
      });
      yield* client.setSpecStatus({ specNo, status: "approved" });
      return specNo;
    }),
  );
  // Two steady customers order the first stock item: one from stock, one made for them.
  const buyers = ctx.specs
    .filter(steady)
    .map((spec) => spec.customer)
    .filter((c, i, all) => all.indexOf(c) === i)
    .slice(0, 2);
  const stockItemOrdered = weekdayOnOrBefore(addDays(today, -6));
  const fromStock = yield* client.createOrderFromSpec({
    specNo: stockItems[0]!,
    customerCode: account(buyers[0]!.code),
    quantity: 250,
    orderType: "sales_only",
    orderDate: iso(stockItemOrdered),
    dueOn: iso(addWorkingDays(today, 3)),
    customerPo: `PO${houseRandom.int(10000, 99999)}`,
  });
  yield* stamped(
    at(addWorkingDays(stockItemOrdered, -2), 15),
    client.adjustStock({
      partId: fromStock.line.partId,
      quantityDelta: 1500,
      reasonCode: "COUNT",
      reasonText: "Stock items counted in",
      locationCode: "FGBAY",
      palletTypeCode: "STD",
      confirmSharedStock: true,
    }),
  );
  yield* client.createOrderFromSpec({
    specNo: stockItems[0]!,
    customerCode: account(buyers[1]!.code),
    quantity: 1000,
    orderDate: iso(today),
    dueOn: iso(addWorkingDays(today, 12)),
    customerPo: `PO${houseRandom.int(10000, 99999)}`,
  });
});

/**
 * Quote CRM (win ratings, a completed follow-up, potential values, a lost reason) and two
 * stocktakes, one posted three weeks ago and one being counted. Runs last, once the quotes
 * exist and no more stock moves.
 */
export const seedLateFeatures = Effect.fn("seed.lateFeatures")(function* (ctx: FeatureContext) {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const { random, today, stamped } = ctx;
  const seeded = sql.in(customerCodes);

  yield* Effect.log("Quote CRM and stocktakes");

  // ---- quote CRM ---------------------------------------------------------------------------

  const sent = yield* sql`
    SELECT quote_no AS "quoteNo" FROM quotes
    WHERE customer_code IN ${seeded} AND status = 'sent' ORDER BY quote_no
  `.pipe(Effect.flatMap(decodeQuotes), Effect.orDie);
  for (const [i, quote] of sent.entries()) {
    yield* client.rateQuote({
      quoteNo: quote.quoteNo,
      winRatingPct: ([75, 50, 20, 66] as const)[i % 4]!,
    });
  }
  const followUps = yield* sql`
    SELECT id FROM crm_tasks
    WHERE customer_code IN ${seeded} AND quote_id IS NOT NULL AND completed_at IS NULL
    ORDER BY id LIMIT 1
  `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
  for (const task of followUps) {
    yield* client.completeCrmTask({
      id: task.id,
      completionNote: "Buyer is comparing two quotes; decision next week",
      followUp: {
        taskTypeCode: "T1",
        dueOn: iso(weekdayOnOrAfter(addDays(today, 7))),
        notes: "Call back for the decision",
      },
    });
  }
  const quoted = ctx.specs.filter(
    (s) => s.product.quote === "pending" || s.product.quote === "unapproved",
  );
  for (const spec of quoted) {
    yield* client.setSpecPotentialValue({
      specNo: spec.specNo,
      potentialValue: random.int(12, 120) * 500,
    });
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
  const stores = yield* client.createStocktake({
    description: "Warehouse board and consumables count",
    scope: "material",
    locationCode: "WHSE",
  });
  const seedMaterials = new Set(
    (yield* sql`
      SELECT id FROM parts
      WHERE part_no IN ${sql.in(sundryPartNos)}
         OR (kind = 'board' AND material_id IN (SELECT id FROM materials
                                               WHERE grade IN ${sql.in(materialGrades)}))
    `.pipe(Effect.flatMap(decodeIds), Effect.orDie)).map((row) => row.id),
  );
  const sundryLines = stores.lines.filter((l) => seedMaterials.has(l.partId));
  for (const line of sundryLines) {
    const counted = random.chance(0.6)
      ? line.currentQty
      : Math.max(0, Math.round(line.currentQty * random.between(0.94, 1.04)));
    // Counted in two lots now and then: each pallet or shelf as it goes.
    const firstLot = counted > 10 && random.chance(0.3) ? Math.floor(counted / 2) : counted;
    yield* client.recordStocktakeCount({
      stocktakeId: stores.id,
      lineId: line.id,
      quantity: firstLot,
    });
    if (firstLot < counted) {
      yield* client.recordStocktakeCount({
        stocktakeId: stores.id,
        lineId: line.id,
        quantity: counted - firstLot,
        ifCounted: "add",
      });
    }
  }
  yield* stamped(at(countDay, 16), client.postStocktake({ id: stores.id }));
  yield* sql`
    UPDATE stocktakes SET frozen_at = ${at(countDay, 7)}, posted_at = ${at(countDay, 16)}
    WHERE id = ${stores.id}
  `.pipe(Effect.orDie);
  yield* sql`
    UPDATE stocktake_counts c
    SET counted_at = ${at(countDay, 8)} + (c.id % 360) * interval '1 minute'
    FROM stocktake_lines l WHERE l.id = c.line_id AND l.stocktake_id = ${stores.id}
  `.pipe(Effect.orDie);

  // One customer's finished stock, being counted today.
  const big = ctx.specs
    .filter(steady)
    .map((s) => s.customer)
    .sort((a, b) => b.volume - a.volume)[0];
  if (big) {
    const finished = yield* client.createStocktake({
      description: `${big.name} finished goods`,
      scope: "finished",
      customerCode: account(big.code),
    });
    for (const line of finished.lines) {
      if (!random.chance(0.65)) continue;
      const counted = random.chance(0.75)
        ? line.currentQty
        : Math.max(0, line.currentQty - random.int(1, 3) * 25);
      yield* client.recordStocktakeCount({
        stocktakeId: finished.id,
        lineId: line.id,
        quantity: counted,
      });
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
  `.pipe(Effect.flatMap(decodeDespatches), Effect.orDie);
  for (const [i, bol] of shipped.slice(0, 2).entries()) {
    yield* sql`
      UPDATE despatch_notes SET delivery_method = 'pickup' WHERE despatch_no = ${bol.despatchNo}
    `.pipe(Effect.orDie);
    yield* client.recordDeliveryWithoutTrip({
      despatchNo: bol.despatchNo,
      outcome: "delivered",
      receiverName: ["J. Park", "L. Ortiz"][i]!,
      note: "",
      shortLines: [],
      emptyPallets: [{ code: "STD", quantity: [14, 6][i]! }],
      capturedAt: at(bol.despatchDate, 14),
      idempotencyKey: `seed-pallets-${bol.despatchNo}`,
    });
  }
  const faulty = shipped[2];
  const [faultyLine] = faulty
    ? (yield* client.getDespatch({ despatchNo: faulty.despatchNo })).lines
    : [];
  if (faulty && faultyLine) {
    yield* client.recordCustomerReturn({
      despatchNo: faulty.despatchNo,
      reason: "quality",
      notes: "Glue seam opened on part of the load",
      returnedOn: iso(addDays(faulty.despatchDate, 2)),
      lines: [
        {
          despatchLineId: faultyLine.id,
          quantity: Math.max(1, Math.round(faultyLine.quantity * 0.1)),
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
  for (const [machineCode, crew] of machineCrews) {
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
    const operatorCode = crew[0]!;
    const start = (kind: "setup" | "run", startedAt: Date) =>
      client
        .startTimer({ machineCode, operationId: job.operationId, kind, operatorCode })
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
        goodQty: Math.max(1, Math.round(job.remainingQty * 0.4)),
        scrapQty: Math.round(job.remainingQty * 0.01),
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
      `stocktake ${stores.id} posted (${sundryLines.length} lines)` +
      (big ? `, one counting for ${big.code}` : "") +
      `, timers on ${timed} machines`,
  );
});
