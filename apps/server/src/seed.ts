/**
 * Fill the local database with a small set of made-up demo records, so every screen of the
 * website has something to show: `pnpm db:seed` (after `pnpm db:migrate`).
 *
 * Everything goes through the real RPC handlers, so numbering, prices, works orders, stock
 * and invoices follow the same rules as in use. Every code starts with ZZ and every name is
 * fictional. Running it again does nothing once the demo customer ZZDEMO1 exists.
 *
 * Uses DATABASE_URL, or this checkout's own database on the shared dev server.
 */

import * as NodePath from "node:path";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { PgClient } from "@effect/sql-pg";
import {
  Authentication,
  CurrentUser,
  type CustomerCode,
  type IsoDate,
  RlOneRpcs,
  StaffUser,
} from "@rl-one/domain";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { devDatabaseUrl } from "../../../infra/dev-database.ts";
import { CustomerHandlers } from "./customers/handlers.ts";
import { DespatchHandlers } from "./despatch/handlers.ts";
import { EstimatingHandlers } from "./estimating/handlers.ts";
import { InvoiceHandlers } from "./invoicing/handlers.ts";
import { ProductionHandlers } from "./production/handlers.ts";
import { PurchasingHandlers } from "./purchasing/handlers.ts";
import { ReferenceHandlers } from "./reference/handlers.ts";
import { SalesOrderHandlers } from "./sales/handlers.ts";
import { SharedLive } from "./shared/index.ts";
import { SpecHandlers } from "./specs/handlers.ts";
import { StockHandlers } from "./stock/handlers.ts";
import { SupplierHandlers } from "./suppliers/handlers.ts";

const repoRoot = NodePath.resolve(import.meta.dirname, "../../..");

/** The made-up member of staff the demo records are created by. */
const demoUser = new StaffUser({
  id: "zz-demo",
  email: "zz-demo@rlpackaging.ca",
  name: "ZZ Demo",
});

const SeedAuthentication = Layer.succeed(Authentication, (effect) =>
  Effect.provideService(effect, CurrentUser, demoUser),
);

/** The handlers of `src/handlers.ts`, signed in as the demo user. */
const Handlers = Layer.mergeAll(
  ReferenceHandlers,
  CustomerHandlers,
  SupplierHandlers,
  EstimatingHandlers,
  SpecHandlers,
  SalesOrderHandlers,
  ProductionHandlers,
  PurchasingHandlers,
  StockHandlers,
  DespatchHandlers,
  InvoiceHandlers,
).pipe(Layer.provide(SharedLive), Layer.merge(SeedAuthentication));

const iso = (offsetDays: number): IsoDate => {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10) as IsoDate;
};

/** Inches to sixteenths. */
const in16 = (inches: number) => Math.round(inches * 16);

const seed = Effect.gen(function* () {
  const rpc = yield* RpcTest.makeClient(RlOneRpcs);

  const existing = yield* Effect.exit(rpc.getCustomer({ code: "ZZDEMO1" as CustomerCode }));
  if (Exit.isSuccess(existing)) {
    yield* Effect.log("Demo data already present");
    return;
  }

  // The demo user's sign-in row, so `created_by` on every demo record points at someone.
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO auth_user (id, name, email, email_verified)
    VALUES (${demoUser.id}, ${demoUser.name}, ${demoUser.email}, true)
    ON CONFLICT DO NOTHING
  `;

  // Code tables ---------------------------------------------------------------------------
  const codes: ReadonlyArray<{
    kind: Parameters<typeof rpc.upsertReferenceCode>[0]["kind"];
    code: string;
    description: string;
    attributes?: Record<string, unknown>;
  }> = [
    { kind: "rep", code: "ZZR1", description: "ZZ Demo Rep" },
    {
      kind: "tax_code",
      code: "ZZHST",
      description: "ZZ demo sales tax",
      attributes: { ratePct: 13 },
    },
    { kind: "crm_task_type", code: "ZZCALL", description: "ZZ phone call" },
    { kind: "crm_task_type", code: "ZZQUOTE", description: "ZZ quote follow-up" },
    { kind: "pallet_type", code: "ZZSTD", description: "ZZ standard pallet" },
    { kind: "location", code: "ZZBAY1", description: "ZZ demo bay 1" },
    { kind: "reason", code: "ZZJAM", description: "ZZ machine jam" },
    { kind: "reason", code: "ZZCOUNT", description: "ZZ count correction" },
    { kind: "lost_reason", code: "ZZPRICE", description: "ZZ lost on price" },
    { kind: "operator", code: "ZZOP1", description: "ZZ Demo Operator" },
    { kind: "operation_code", code: "ZZPRINT", description: "ZZ print and slot" },
    { kind: "operation_code", code: "ZZDIECUT", description: "ZZ die cut" },
    { kind: "operation_code", code: "ZZGLUE", description: "ZZ fold and glue" },
  ];
  for (const c of codes) {
    yield* rpc.upsertReferenceCode({
      kind: c.kind,
      code: c.code,
      description: c.description,
      ...(c.attributes ? { attributes: c.attributes } : {}),
    });
  }

  // Estimating master data ----------------------------------------------------------------
  yield* rpc.upsertFlute({
    code: "ZZB",
    description: "ZZ demo B flute",
    glueFlap16ths: in16(1.25),
    thickness16ths: 2,
    stackHeight: 50,
  });
  yield* rpc.upsertFlute({
    code: "ZZC",
    description: "ZZ demo C flute",
    glueFlap16ths: in16(1.375),
    thickness16ths: 3,
    stackHeight: 40,
  });

  const machine = (
    code: string,
    description: string,
    operationCode: string,
    capabilities: ReadonlyArray<"printer" | "slotter" | "die_cutter" | "gluer">,
    runSpeed: number,
    planningSeq: number,
  ) =>
    rpc.createMachine({
      code,
      description,
      operationCode,
      operators: 2,
      runSpeed,
      setupMinutes: 45,
      hoursPerDay: 8,
      labourRate: 32,
      variableRate: 18,
      fixedRate: 25,
      boardWastePct: 3,
      capabilities,
      isPlanningResource: true,
      planningSeq,
    });
  yield* machine("ZZPRT", "ZZ demo printer-slotter", "ZZPRINT", ["printer", "slotter"], 3000, 1);
  yield* machine("ZZDIE", "ZZ demo rotary die cutter", "ZZDIECUT", ["die_cutter"], 2000, 2);
  yield* machine("ZZGLU", "ZZ demo folder-gluer", "ZZGLUE", ["gluer"], 6000, 3);

  const rsc = yield* rpc.createStyle({
    styleNo: "ZZ201",
    fluteCode: "ZZB",
    description: "ZZ regular slotted container",
    flapRequired: true,
    minJobValue: 150,
    route: [
      { seq: 20, machineCode: "ZZPRT" },
      { seq: 30, machineCode: "ZZGLU" },
    ],
  });
  const tray = yield* rpc.createStyle({
    styleNo: "ZZ411",
    fluteCode: "ZZC",
    description: "ZZ die-cut tray",
    minJobValue: 200,
    route: [{ seq: 20, machineCode: "ZZDIE" }],
  });

  const gradeB = yield* rpc.createMaterial({
    grade: "ZZ ECT32 B",
    fluteCode: "ZZB",
    description: "ZZ demo 32 ECT kraft, B flute",
    lbsPerMsf: 78,
  });
  const gradeC = yield* rpc.createMaterial({
    grade: "ZZ ECT44 C",
    fluteCode: "ZZC",
    description: "ZZ demo 44 ECT kraft, C flute",
    lbsPerMsf: 96,
  });

  // Suppliers -----------------------------------------------------------------------------
  yield* rpc.createSupplier({
    code: "ZZMILL1",
    name: "ZZ Demo Board Mill",
    addressLines: ["100 Fictional Road", "Sampletown ON"],
    postcode: "Z0Z 0Z0",
    phone: "555-0100",
    email: "orders@example.com",
    poEmail: "orders@example.com",
  });
  yield* rpc.createSupplierContact({
    supplierCode: "ZZMILL1",
    surname: "Sample",
    forename: "Pat",
    jobTitle: "Customer service",
    email: "pat@example.com",
  });
  yield* rpc.createSupplier({
    code: "ZZSUND1",
    name: "ZZ Demo Supplies",
    addressLines: ["7 Example Avenue", "Sampletown ON"],
    postcode: "Z0Z 0Z1",
    phone: "555-0101",
  });
  const bands = (base: number) => [
    { fromFt2: 0, toFt2: 4999, pricePerMsf: base + 60 },
    { fromFt2: 5000, toFt2: 19999, pricePerMsf: base + 25 },
    { fromFt2: 20000, toFt2: 999999, pricePerMsf: base },
  ];
  const millB = yield* rpc.upsertSupplierMaterial({
    materialId: gradeB.id,
    supplierCode: "ZZMILL1",
    supplierRef: "ZZ-32B",
    transportCost: 12,
    bands: bands(640),
  });
  const millC = yield* rpc.upsertSupplierMaterial({
    materialId: gradeC.id,
    supplierCode: "ZZMILL1",
    supplierRef: "ZZ-44C",
    transportCost: 12,
    bands: bands(780),
  });

  // Production calendar -------------------------------------------------------------------
  yield* rpc.setCalendarDay({ day: iso(10), hours: 0, note: "ZZ demo plant holiday" });
  yield* rpc.setCalendarDay({ machineCode: "ZZPRT", day: iso(3), hours: 10, note: "ZZ overtime" });

  // Customers -----------------------------------------------------------------------------
  const customer = (code: string, name: string, accountType: "customer" | "prospect") =>
    rpc.createCustomer({
      code: code as CustomerCode,
      name,
      accountType,
      addressLines: [`${code.slice(-1)} Demo Street`, "Sampletown ON"],
      postcode: "Z0Z 1A1",
      phone: "555-0110",
      email: "buyer@example.com",
      repCode: "ZZR1",
      taxCode: "ZZHST",
      creditLimit: 25000,
      creditStatus: "clear",
      paymentTerms: "Net 30",
    });
  const foods = yield* customer("ZZDEMO1", "ZZ Demo Foods", "customer");
  const hardware = yield* customer("ZZDEMO2", "ZZ Demo Hardware", "customer");
  const farms = yield* customer("ZZDEMO3", "ZZ Demo Farms", "customer");
  yield* customer("ZZDEMOP", "ZZ Demo Prospect Co", "prospect");

  for (const [c, surname, forename] of [
    [foods.code, "Example", "Alex"],
    [hardware.code, "Placeholder", "Sam"],
    [farms.code, "Fictional", "Jordan"],
  ] as const) {
    yield* rpc.createContact({
      customerCode: c,
      surname,
      forename,
      jobTitle: "Purchasing",
      email: "buyer@example.com",
      phone: "555-0120",
    });
  }
  const dock = yield* rpc.createDeliveryAddress({
    customerCode: foods.code,
    name: "ZZ Demo Foods warehouse",
    addressLines: ["20 Loading Dock Lane", "Sampletown ON"],
    postcode: "Z0Z 2B2",
    isDefault: true,
    deliveryRestrictions: ["tail_lift"],
  });

  // Specifications ------------------------------------------------------------------------
  const spec = (
    customerCode: CustomerCode,
    description: string,
    customerRef: string,
    style: { id: number },
    material: { id: number },
    l: number,
    w: number,
    d: number,
  ) =>
    rpc.createSpec({
      customerCode,
      description,
      customerRef,
      styleId: style.id,
      supplierMaterialId: material.id,
      length16ths: in16(l),
      width16ths: in16(w),
      depth16ths: in16(d),
      joint: "internal",
      closure: "glue",
      printed: true,
      printMethod: "flexo",
      colours: ["Black"],
      palletTypeCode: "ZZSTD",
      palletQty: 500,
    });
  const breaks = (costPer1000: number) =>
    [500, 1000, 2500, 5000].map((quantity, i) => ({
      quantity,
      totalCostPer1000: costPer1000 - i * 40,
      markupPct: 35 - i * 3,
    }));
  const priced = (specNo: number, costPer1000: number) =>
    rpc.setSpecQtyBreaks({ specNo, breaks: breaks(costPer1000) });

  const cereal = yield* spec(
    foods.code,
    "ZZ cereal shipper",
    "ZZ-CER-12",
    rsc,
    millB,
    18.3125,
    12,
    10,
  );
  yield* priced(cereal.specNo, 820);
  yield* rpc.setSpecStatus({ specNo: cereal.specNo, status: "approved" });

  const snack = yield* spec(
    foods.code,
    "ZZ snack display tray",
    "ZZ-SNK-06",
    tray,
    millC,
    15,
    10.5,
    3,
  );
  yield* priced(snack.specNo, 640);
  yield* rpc.setSpecStatus({ specNo: snack.specNo, status: "approved" });

  const toolbox = yield* spec(
    hardware.code,
    "ZZ toolbox outer",
    "ZZ-TBX-01",
    rsc,
    millC,
    24,
    16,
    14,
  );
  yield* priced(toolbox.specNo, 1450);
  yield* rpc.setSpecStatus({ specNo: toolbox.specNo, status: "approved" });

  const bolts = yield* spec(hardware.code, "ZZ bolt carton", "ZZ-BLT-50", rsc, millB, 9, 6, 4);
  yield* priced(bolts.specNo, 380);
  yield* rpc.setSpecStatus({ specNo: bolts.specNo, status: "unapproved" });
  yield* rpc.raiseSpecVersion({
    specNo: bolts.specNo,
    versionReason: "ZZ demo: customer asked for a taller carton",
  });
  yield* rpc.updateSpecVersion({ specNo: bolts.specNo, depth16ths: in16(5) });

  const produce = yield* spec(farms.code, "ZZ produce box", "ZZ-PRD-20", rsc, millC, 20, 13, 9);
  const eggs = yield* spec(farms.code, "ZZ egg flat carrier", "ZZ-EGG-30", tray, millB, 12, 12, 2);
  yield* priced(eggs.specNo, 300);
  yield* rpc.setSpecStatus({ specNo: eggs.specNo, status: "dead", lostReasonCode: "ZZPRICE" });
  const oldMailer = yield* spec(farms.code, "ZZ old mailer", "ZZ-MLR-01", rsc, millB, 10, 8, 3);
  yield* rpc.archiveSpec({ specNo: oldMailer.specNo, archived: true });

  yield* rpc.createSpecSample({
    specNo: bolts.specNo,
    requestedBy: "ZZ Demo",
    dueOn: iso(5),
    quantity: 5,
    notes: "ZZ demo: plain samples for a fit test",
  });
  const produceSample = yield* rpc.createSpecSample({
    specNo: produce.specNo,
    requestedBy: "ZZ Demo",
    requestedOn: iso(-14),
    dueOn: iso(-7),
    quantity: 3,
  });
  yield* rpc.replySpecSample({
    id: produceSample.id,
    status: "approved",
    repliedBy: "ZZ Demo",
    replyNotes: "ZZ demo: fits the produce trays",
  });

  // CRM -----------------------------------------------------------------------------------
  yield* rpc.createCrmTask({
    customerCode: foods.code,
    taskTypeCode: "ZZCALL",
    assignedTo: demoUser.email,
    dueOn: iso(-3),
    notes: "ZZ demo: check stock levels before the busy season",
  });
  yield* rpc.createCrmTask({
    customerCode: hardware.code,
    specNo: bolts.specNo,
    taskTypeCode: "ZZQUOTE",
    assignedTo: demoUser.email,
    dueOn: iso(7),
    notes: "ZZ demo: follow up the bolt carton quote",
    ratingPct: 60,
  });
  const farmsCall = yield* rpc.createCrmTask({
    customerCode: farms.code,
    taskTypeCode: "ZZCALL",
    assignedTo: demoUser.email,
    dueOn: iso(-10),
    notes: "ZZ demo: introduce the produce box",
  });
  yield* rpc.completeCrmTask({
    id: farmsCall.id,
    completionNote: "ZZ demo: samples requested",
    followUp: { taskTypeCode: "ZZQUOTE", dueOn: iso(14), notes: "ZZ demo: price the produce box" },
  });

  // Sales orders and works orders ---------------------------------------------------------
  const first = yield* rpc.createOrderFromSpec({
    specNo: cereal.specNo,
    quantity: 1000,
    dueOn: iso(5),
    customerPo: "ZZ-PO-1001",
    deliveryAddressId: dock.id,
  });
  const orderNo = first.order.orderNo;
  const second = yield* rpc.createOrderFromSpec({
    specNo: snack.specNo,
    quantity: 2500,
    dueOn: iso(9),
    customerPo: "ZZ-PO-1002",
  });
  const third = yield* rpc.createOrderFromSpec({
    specNo: toolbox.specNo,
    quantity: 500,
    dueOn: iso(12),
    customerPo: "ZZ-HW-77",
  });
  // A repeat of the cereal shipper from stock, priced from the customer's price bands. A part
  // appears once per order, so it goes on the customer's second order.
  const repeat = yield* rpc.addOrderLine({
    orderNo: second.order.orderNo,
    partId: first.line.partId,
    quantity: 500,
    dueOn: iso(20),
  });
  yield* rpc.setCustomerPriceBands({
    customerCode: foods.code,
    partId: first.line.partId,
    bands: [
      { fromQty: 0, priceEach: 1.32 },
      { fromQty: 1000, priceEach: 1.21 },
      { fromQty: 5000, priceEach: 1.08 },
    ],
    reason: "ZZ demo: annual price review",
  });

  const jobNo = (line: { worksOrderNo: number | null }) => {
    if (line.worksOrderNo === null) throw new Error("expected a works order");
    return line.worksOrderNo;
  };
  const cerealJob = jobNo(first.line);
  const snackJob = jobNo(second.line);
  const toolboxJob = jobNo(third.line);

  // Plan the snack and toolbox jobs into the coming days.
  for (const [woNo, offset] of [
    [snackJob, 2],
    [toolboxJob, 4],
  ] as const) {
    const job = yield* rpc.getWorksOrder({ woNo });
    const machineOps = job.operations.filter((op) => op.machineCode.startsWith("ZZ"));
    for (const [i, op] of machineOps.entries()) {
      yield* rpc.planOperation({
        operationId: op.id,
        plannedOn: iso(offset + i),
        sequenceOnDay: 1,
      });
    }
  }
  yield* rpc.markJobSheetPrinted({ woNo: snackJob });

  // Board for the cereal job: a stock board part, a board PO, part received, issued.
  const sheet = yield* rpc.createPart({
    kind: "board",
    materialId: gradeB.id,
    deckle16ths: in16(62),
    chop16ths: in16(45),
    isStockBoard: true,
    sheetCost: 0.82,
    minStock: 2000,
    reorderLevel: 3000,
  });
  const boardPo = yield* rpc.createPurchaseOrder({
    type: "board",
    supplierCode: "ZZMILL1",
    notes: "ZZ demo board for the cereal shipper job",
    lines: [
      { partId: sheet.id, quantity: 1000, price: 665, dueOn: iso(1), worksOrderNo: cerealJob },
    ],
  });
  const boardLine = boardPo.lines[0]!;
  const grn = yield* rpc.receiveGoods({
    poNo: boardPo.poNo,
    supplierAdviceNo: "ZZ-ADV-501",
    lines: [
      {
        poLineId: boardLine.id,
        quantity: 600,
        pallets: [{ quantity: 600, locationCode: "ZZBAY1" }],
      },
    ],
  });
  const boardPallet = grn.lines[0]!.palletIds[0]!;
  yield* rpc.issueMaterial({ woNo: cerealJob, palletId: boardPallet, quantity: 550 });

  // A second board size with free stock, put in by a stock adjustment.
  const sheetC = yield* rpc.createPart({
    kind: "board",
    materialId: gradeC.id,
    deckle16ths: in16(70),
    chop16ths: in16(52),
    isStockBoard: true,
    sheetCost: 1.24,
    minStock: 500,
  });
  yield* rpc.adjustStock({
    partId: sheetC.id,
    quantityDelta: 1200,
    reasonCode: "ZZCOUNT",
    reasonText: "ZZ demo: opening stock",
    locationCode: "ZZBAY1",
    palletTypeCode: "ZZSTD",
  });

  // Book the cereal job through its machines, then receive it to stock.
  const cerealOps = (yield* rpc.getWorksOrder({ woNo: cerealJob })).operations;
  for (const op of cerealOps) {
    yield* rpc.bookProduction({
      operationId: op.id,
      goodQty: 1010,
      scrapQty: 15,
      setupHours: 0.75,
      runHours: 0.5,
      downHours: 0.25,
      reasonCode: "ZZJAM",
      operatorCode: "ZZOP1",
      notes: "ZZ demo booking",
    });
    yield* rpc.completeOperation({ operationId: op.id });
  }
  yield* rpc.bookToStock({
    woNo: cerealJob,
    quantity: 1000,
    pallets: [
      { quantity: 500, palletTypeCode: "ZZSTD" },
      { quantity: 500, palletTypeCode: "ZZSTD" },
    ],
  });

  // Book the first machine of the toolbox job part way.
  const toolboxOps = (yield* rpc.getWorksOrder({ woNo: toolboxJob })).operations;
  const firstToolboxOp = toolboxOps.find((op) => op.machineCode.startsWith("ZZ"));
  if (firstToolboxOp) {
    yield* rpc.bookProduction({
      operationId: firstToolboxOp.id,
      goodQty: 200,
      runHours: 0.25,
      operatorCode: "ZZOP1",
    });
  }

  // Despatch part of the cereal line: the despatch raises the invoice.
  const despatch = yield* rpc.createDespatch({
    customerCode: foods.code,
    deliveryAddressId: dock.id,
    haulier: "ZZ Demo Haulage",
    narrative: "ZZ demo first delivery",
    lines: [{ salesOrderLineId: first.line.id, quantity: 600 }],
  });
  const invoiceNo = despatch.invoiceNo!;
  yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
  const invoice = yield* rpc.getInvoice({ invoiceNo });
  yield* rpc.createCreditNote({
    invoiceNo,
    narrative: "ZZ demo: one box crushed in transit",
    lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 1 }],
  });

  // Other paperwork: an open sundry PO and a manual invoice.
  yield* rpc.createPurchaseOrder({
    type: "sundry",
    supplierCode: "ZZSUND1",
    notes: "ZZ demo sundries",
    lines: [
      {
        description: "ZZ stretch wrap rolls",
        quantity: 24,
        unitCode: "EAC",
        price: 18.5,
        dueOn: iso(6),
      },
      {
        description: "ZZ pallet labels (box)",
        quantity: 4,
        unitCode: "EAC",
        price: 42,
        dueOn: iso(6),
      },
    ],
  });
  yield* rpc.createManualInvoice({
    customerCode: hardware.code,
    customerPo: "ZZ-HW-77",
    narrative: "ZZ demo: cutting die",
    lines: [{ description: "ZZ cutting die for the toolbox outer", quantity: 1, price: 850 }],
  });

  yield* Effect.log(
    `Demo data created: orders ${orderNo}, ${second.order.orderNo}, ${third.order.orderNo}, jobs ${cerealJob}, ${snackJob}, ${toolboxJob}, repeat line ${repeat.line.orderNo}/${repeat.line.lineNo}, board PO ${boardPo.poNo}, despatch ${despatch.despatchNo}`,
  );
});

const program = Effect.gen(function* () {
  const configured = yield* Config.option(Config.Redacted("DATABASE_URL"));
  const url = Option.isSome(configured)
    ? Redacted.value(configured.value)
    : devDatabaseUrl(repoRoot);
  yield* seed.pipe(
    Effect.scoped,
    Effect.provide(Handlers.pipe(Layer.provideMerge(PgClient.layer({ url: Redacted.make(url) })))),
  );
});

program.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
