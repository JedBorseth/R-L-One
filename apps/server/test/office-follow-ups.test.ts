import { expect } from "@effect/vitest";
import { businessDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { addDays } from "../src/production/Calendar.ts";
import { boughtFor, orderToSite } from "./office-records.ts";
import { intoStock, jobWithoutSteps, shipLines } from "./records.ts";
import {
  as,
  asRoles,
  type Columns,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  staffNamed,
  suite,
  update,
  zz,
} from "./support.ts";
import { newTrip, newTruck } from "./transport-records.ts";

/**
 * What the order desk follows up on: goods a supplier ships to the customer, a supplier's new
 * date, orders later than promised, and putting a BOL right (docs/transport.md, docs/sales.md).
 */

/** An open order line for 100 of a finished item with no job, due `dueOn`. */
const orderLine = (dueOn = "2033-04-01", more: Columns = {}) =>
  orderToSite({ orderType: "sales_only", price: 2, costPrice: 1, dueOn, ...more });

/** An `orderLine` with goods in stock to ship; `ship` ships 10 of them unless told otherwise. */
const stockedLine = (quantity = 100) =>
  Effect.gen(function* () {
    const line = yield* orderLine();
    yield* intoStock(line.partId, quantity);
    const ship = (more: Parameters<typeof shipLines>[2] = {}) =>
      shipLines(line.customerCode, [[line.lineId, 10]], more);
    return { ...line, ship };
  });

/** Has somebody watch an order; what their bell says, whenever it is run. */
const watching = ({ orderNo }: { readonly orderNo: number }) =>
  Effect.gen(function* () {
    const watcher = yield* staffNamed("ZZ Desk", ["readonly"]);
    const key = String(orderNo);
    yield* rpc.setRecordWatch({ kind: "salesOrder", key, watching: true }).pipe(as(watcher));
    return rpc.listNotifications({}).pipe(
      as(watcher),
      Effect.map((page) => page.notifications.map((n) => n.excerpt)),
    );
  });

suite("office follow-ups", (it) => {
  it("receives a drop-shipped PO without stock, closing it with nothing to chase", function* () {
    const line = yield* orderLine();
    const { poNo, poLineId } = yield* boughtFor(line);
    const told = yield* watching(line);

    const receipt = yield* rpc.receiveGoods({
      poNo,
      directToCustomer: true,
      lines: [{ poLineId, quantity: 100 }],
    });
    expect(receipt).toMatchObject({ directToCustomer: true, lines: [{ quantity: 100 }] });
    expect(yield* rpc.getPurchaseOrder({ poNo })).toMatchObject({
      status: "complete",
      lines: [{ receivedQty: 100, status: "complete" }],
    });

    // Nothing arrived here, and there is no rest to ask for.
    expect(yield* sql`SELECT id FROM pallets WHERE part_id = ${line.partId}`).toEqual([]);
    const followUps = yield* sql`
      SELECT id FROM purchase_follow_ups WHERE po_line_id = ${poLineId}
    `;
    expect(followUps).toEqual([]);
    expect(yield* told).toEqual([
      expect.stringContaining(`The supplier delivered PO ${poNo} to the customer`),
    ]);

    // Cancelled, it is to come again.
    yield* rpc.cancelGoodsReceipt({ grnNo: receipt.grnNo, reason: "ZZ wrong PO" });
    expect((yield* rpc.getPurchaseOrder({ poNo })).lines[0]).toMatchObject({
      receivedQty: 0,
      status: "open",
    });
  });

  it("lets the order desk record goods the customer has, and put nothing into stock", function* () {
    const desk = asRoles(["orderdesk"]);
    const { poNo, poLineId } = yield* boughtFor(yield* orderLine());
    const lines = [{ poLineId, quantity: 100 }] as const;

    // Into stock is still the dock's, on this PO too.
    const dockOnly = refusedAs("Forbidden", { permission: "goods.receive" });
    yield* rpc.receiveGoods({ poNo, lines }).pipe(desk, dockOnly);
    yield* rpc.receiveGoods({ poNo, lines, directToCustomer: false }).pipe(desk, dockOnly);
    // Nor can it pass goods that come to us off as the customer's.
    const ours = yield* boughtFor(yield* orderLine(), "company");
    yield* rpc
      .receiveGoods({
        poNo: ours.poNo,
        directToCustomer: true,
        lines: [{ poLineId: ours.poLineId, quantity: 100 }],
      })
      .pipe(desk, refusedAs("ValidationFailed"));
    // Somebody who does neither job records nothing.
    const direct = rpc.receiveGoods({ poNo, directToCustomer: true, lines });
    yield* direct.pipe(asRoles(["sales"]), refusedAs("Forbidden"));

    expect(yield* direct.pipe(desk)).toMatchObject({ directToCustomer: true });
    expect((yield* rpc.getPurchaseOrder({ poNo })).status).toBe("complete");
  });

  it("lets the order desk cancel a receipt of goods the customer has, saying why", function* () {
    const desk = asRoles(["orderdesk"]);
    const { poNo, poLineId, supplierCode } = yield* boughtFor(yield* orderLine());
    const lines = [{ poLineId, quantity: 100 }] as const;
    const record = rpc.receiveGoods({ poNo, directToCustomer: true, lines }).pipe(desk);
    const { grnNo } = yield* record;

    const unexplained = rpc.cancelGoodsReceipt({ grnNo, reason: "  " });
    yield* unexplained.pipe(desk, refusedAs("ValidationFailed"));
    const reason = "ZZ the truck never came";
    yield* rpc.cancelGoodsReceipt({ grnNo, reason }).pipe(desk);
    const po = yield* rpc.getPurchaseOrder({ poNo });
    expect(po.lines[0]).toMatchObject({ receivedQty: 0, status: "open" });
    const history = yield* rpc.listRecordHistory({ kind: "goodsReceipt", key: String(grnNo) });
    expect(history.entries[0]!.fields).toContainEqual(
      expect.objectContaining({ field: "cancel_reason", after: reason }),
    );

    // Billed, it stays, whoever asks.
    const billed = yield* record;
    yield* rpc.allocatePurchaseInvoice({
      supplierCode,
      invoiceNo: zz("ZZINV"),
      invoiceDate: businessDate(new Date()),
      receipts: [{ grnLineId: billed.lines[0]!.id }],
      acceptVariance: true,
    });
    const onInvoice = rpc.cancelGoodsReceipt({ grnNo: billed.grnNo, reason });
    yield* onInvoice.pipe(desk, refusedAs("InvalidState"));

    // Goods that came here are still the dock's to cancel.
    const ours = yield* boughtFor(yield* orderLine(), "company");
    const dock = yield* rpc.receiveGoods({
      poNo: ours.poNo,
      lines: [{ poLineId: ours.poLineId, quantity: 100 }],
    });
    const dockReceipt = rpc.cancelGoodsReceipt({ grnNo: dock.grnNo, reason });
    yield* dockReceipt.pipe(desk, refusedAs("Forbidden", { permission: "goods.receive" }));
  });

  it("puts goods into stock unless the PO delivers to the customer", function* () {
    const { poNo, poLineId } = yield* boughtFor(yield* orderLine(), "company");
    yield* rpc
      .receiveGoods({ poNo, directToCustomer: true, lines: [{ poLineId, quantity: 100 }] })
      .pipe(refusedAs("ValidationFailed"));
    const receipt = yield* rpc.receiveGoods({ poNo, lines: [{ poLineId, quantity: 100 }] });
    expect(receipt.directToCustomer).toBe(false);
  });

  it("a supplier's new date reaches the chase list, the customer and the watchers", function* () {
    const today = businessDate();
    const line = yield* orderLine(addDays(today, 20));
    // Due last week: late until the supplier says when.
    const { poNo, poLineId, supplierCode } = yield* boughtFor(line, "company", addDays(today, -7));
    const told = yield* watching(line);
    const late = rpc
      .listPurchaseOrderLines({
        supplierCode,
        outstandingOnly: true,
        expectedTo: addDays(today, -1),
      })
      .pipe(Effect.map((rows) => rows.map((r) => r.poNo)));
    expect(yield* late).toEqual([poNo]);

    const eta = addDays(today, 30);
    yield* rpc.setExpectedDeliveryEta({
      poLineIds: [poLineId],
      etaOn: eta,
      etaPart: null,
      note: "ZZ mill down",
    });
    expect(yield* late).toEqual([]);
    const [booked] = yield* rpc.listPurchaseOrderLines({ supplierCode });
    expect(booked).toMatchObject({ etaOn: eta, etaSet: true, dueOn: addDays(today, -7) });

    const { token } = yield* rpc.createStatusLink({ orderNo: line.orderNo });
    expect((yield* rpc.getOrderStatus({ token })).orders[0]!.lines[0]!.eta).toBe(eta);
    expect(yield* told).toEqual([
      expect.stringContaining(`Goods on PO ${poNo} are now expected after the order is due`),
    ]);
  });

  it("tells an order's watchers when a sundry PO bought for it arrives", function* () {
    const line = yield* orderLine();
    const told = yield* watching(line);
    const po = yield* rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode: yield* fixtures.supplier(),
      salesOrderNo: line.orderNo,
      lines: [{ description: "ZZ tape", quantity: 5, price: 1 }],
    });
    yield* rpc.receiveGoods({ poNo: po.poNo, lines: [{ poLineId: po.lines[0]!.id, quantity: 5 }] });
    expect(yield* told).toEqual([expect.stringContaining(`Goods arrived on PO ${po.poNo}`)]);
  });

  it("lists a late order line with no job, whom to tell and what happens next", function* () {
    // Due long ago, so it is among the first listed.
    const line = yield* orderLine("2001-02-05");
    const { customerCode, orderNo } = line;
    const buyer = { forename: "ZZ", surname: "Buyer", phone: "604 555 0100" };
    const email = "zz-buyer@example.com";
    const contactId = yield* insert("contacts", { customerCode, ...buyer, email });
    yield* update("sales_orders", { orderNo }, { contactId });
    yield* rpc.amendOrderLine({
      lineId: line.lineId,
      dueOn: day("2001-02-09"),
      dueReason: "board",
    });
    const find = rpc
      .jobsAtRisk({ asOf: day("2033-01-01") })
      .pipe(Effect.map(({ moved }) => moved!.rows.find((r) => r.salesOrderLineId === line.lineId)));
    expect(yield* find).toMatchObject({
      orderNo,
      woNo: null,
      customerCode,
      daysPastPromise: 4,
      contactName: "ZZ Buyer",
      contactPhone: "604 555 0100",
      nextStep: "",
      owner: null,
    });
    // Someone who can't see contacts learns who, not how to reach them.
    expect(yield* find.pipe(asRoles(["shopfloor"]))).toMatchObject({
      contactName: "ZZ Buyer",
      contactPhone: "",
      contactEmail: "",
    });

    const owner = yield* staffNamed("ZZ Owner", ["sales"]);
    yield* rpc.setLateOrderStep({
      salesOrderLineId: line.lineId,
      nextStep: " ZZ call the supplier ",
      owner: owner.email as never,
    });
    expect(yield* find).toMatchObject({
      nextStep: "ZZ call the supplier",
      owner: owner.email,
      ownerName: "ZZ Owner",
    });
    yield* rpc.setLateOrderStep({ salesOrderLineId: line.lineId, nextStep: "", owner: null });
    expect(yield* find).toMatchObject({ nextStep: "", owner: null, ownerName: null });
    // The order's History keeps the step after it is taken off.
    const history = yield* rpc.listRecordHistory({ kind: "salesOrder", key: String(orderNo) });
    const steps = history.entries.filter((e) => e.table === "late_order_steps");
    expect(steps.map((e) => e.action)).toEqual(["delete", "insert"]);
    yield* rpc
      .setLateOrderStep({ salesOrderLineId: 2_000_000_000, nextStep: "ZZ", owner: null })
      .pipe(refusedAs("NotFound"));
  });

  it("fills in the ship-to's usual carrier, else the customer's, on a carrier BOL", function* () {
    const { customerCode, addressId, ship } = yield* stockedLine();
    yield* rpc.updateCustomer({
      code: customerCode,
      carrierName: "ZZ Freight",
      freightBillTo: "ZZ Third Party, acct 1",
      freightClass: "55",
    });
    yield* update("delivery_addresses", { id: addressId }, { freightBillTo: "ZZ Site payer" });
    expect(yield* ship({ deliveryMethod: "carrier" })).toMatchObject({
      haulier: "ZZ Freight",
      freightBillTo: "ZZ Site payer",
      freightClass: "55",
    });
    // What was typed wins, cleared too.
    expect(
      yield* ship({ deliveryMethod: "carrier", haulier: "", freightClass: "70" }),
    ).toMatchObject({ haulier: "", freightBillTo: "ZZ Site payer", freightClass: "70" });
    // Our own truck bills nobody.
    expect(yield* ship({ deliveryMethod: "own_truck" })).toMatchObject({
      haulier: "",
      freightBillTo: "",
      freightClass: "",
    });
  });

  it("says who let an account on stop ship, until the override is used", function* () {
    const { customerCode, ship } = yield* stockedLine();
    yield* rpc.updateCustomer({ code: customerCode, creditStatus: "on_stop" });
    const by = rpc
      .listDespatchableLines({ customerCode })
      .pipe(Effect.map(([row]) => row!.stopOverriddenBy));
    expect(yield* by).toBeNull();
    // An override for an order lets no shipment through.
    yield* rpc.createCreditOverride({ customerCode, kind: "order", reason: "ZZ paid" });
    expect(yield* by).toBeNull();
    const boss = yield* staffNamed("ZZ Credit", ["accounts"]);
    yield* rpc
      .createCreditOverride({ customerCode, kind: "despatch", reason: "ZZ paid" })
      .pipe(as(boss));
    expect(yield* by).toBe("ZZ Credit");
    yield* ship();
    expect(yield* by).toBeNull();
  });

  it("corrects a BOL and its pending invoice, but never an issued one", function* () {
    const line = yield* orderLine("2033-04-01", { palletPrice: 11 });
    const today = businessDate();
    yield* intoStock(line.partId, 100, { movedOn: addDays(today, -5) });
    const made = yield* shipLines(line.customerCode, [[line.lineId, 100]], {
      despatchDate: today,
      palletCount: 2,
      grossWeight: 500,
    });
    const { despatchNo } = made;
    const invoiceNo = made.invoiceNo!;
    expect(made.palletsBilled).toBe(2);
    const invoice = rpc.getInvoice({ invoiceNo });
    const goods = (yield* invoice).goodsTotal!;

    // Without asking, the invoice keeps its pallets; its date follows the BOL's.
    const before = addDays(today, -1);
    const fixed = yield* rpc.correctDespatch({
      despatchNo,
      despatchDate: before,
      palletCount: 3,
      grossWeight: 640,
      volume: null,
      narrative: "ZZ dock 4",
    });
    expect(fixed).toMatchObject({
      despatchDate: before,
      palletCount: 3,
      grossWeight: 640,
      narrative: "ZZ dock 4",
      palletsBilled: 2,
    });
    expect(yield* invoice).toMatchObject({ invoiceDate: before, goodsTotal: goods });
    // The goods left stock on the BOL's day, which stock is valued by.
    expect(
      yield* sql`SELECT moved_on::text AS on FROM stock_movements
                     WHERE reference = ${`BOL ${despatchNo}`}`,
    ).toEqual([{ on: before }]);

    // Asked to, it bills the new count at the price it has.
    yield* rpc.correctDespatch({ despatchNo, updateInvoice: true });
    expect((yield* invoice).goodsTotal).toBeCloseTo(goods + 11, 2);

    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    yield* rpc.correctDespatch({ despatchNo, despatchDate: today }).pipe(refusedAs("InvalidState"));
    const after = yield* rpc.correctDespatch({ despatchNo, palletCount: 4, updateInvoice: true });
    expect(after).toMatchObject({ palletCount: 4, palletsBilled: 3 });
    expect((yield* invoice).goodsTotal).toBeCloseTo(goods + 11, 2);

    // Who changed what is kept.
    const history = yield* rpc.listRecordHistory({ kind: "despatch", key: String(despatchNo) });
    expect(JSON.stringify(history)).toContain("640");
  });

  it("lists the pickups that are ready and nobody has collected", function* () {
    const { customerCode, orderNo, ship } = yield* stockedLine();
    // Somebody's order: nobody's would tell the whole order desk, other tests' people too.
    const seller = yield* staffNamed("ZZ Seller", ["sales"]);
    yield* update("sales_orders", { orderNo }, { createdBy: seller.id });
    const { despatchNo } = yield* ship({ deliveryMethod: "pickup" });
    const waiting = rpc
      .pageDespatches({ customerCode, readyForPickup: true })
      .pipe(Effect.map(({ rows }) => rows.map((d) => d.despatchNo)));
    expect(yield* waiting).toEqual([]);
    yield* rpc.setReadyForPickup({ despatchNo, ready: true });
    expect(yield* waiting).toEqual([despatchNo]);
    expect((yield* rpc.workQueues({ asOf: businessDate() })).pickupsWaiting).toBeGreaterThan(0);
    yield* insert("stop_deliveries", {
      despatchNo,
      outcome: "delivered",
      receiverName: "ZZ Collector",
      note: "",
      capturedAt: new Date(),
      idempotencyKey: `zz-pickup-${despatchNo}`,
    });
    expect(yield* waiting).toEqual([]);
  });

  it("shows the customer the carrier, its PRO number and the proof staff let them see", function* () {
    const { orderNo, ship } = yield* stockedLine();
    const { token } = yield* rpc.createStatusLink({ orderNo });
    const { despatchNo } = yield* ship({
      deliveryMethod: "carrier",
      haulier: "ZZ Freight",
      proNumber: "ZZ-PRO-1",
    });
    const shipment = rpc
      .getOrderStatus({ token })
      .pipe(Effect.map((view) => view.orders[0]!.lines[0]!.shipments[0]!));
    expect(yield* shipment).toMatchObject({
      carrier: "ZZ Freight",
      proNumber: "ZZ-PRO-1",
      hasProof: false,
    });

    const pdf = new TextEncoder().encode("%PDF-1.4 ZZ proof");
    yield* rpc.uploadProofOfDelivery({
      despatchNo,
      fileName: "zz-proof.pdf",
      contentType: "application/pdf",
      data: pdf,
    });
    // Ours alone until somebody says otherwise.
    expect((yield* shipment).hasProof).toBe(false);
    yield* rpc.getOrderStatusProof({ token, despatchNo }).pipe(refusedAs("StatusLinkInvalid"));
    yield* rpc.setProofForCustomer({ despatchNo, customerMaySee: true });
    expect((yield* shipment).hasProof).toBe(true);
    const proof = yield* rpc.getOrderStatusProof({ token, despatchNo });
    expect(proof.contentType).toBe("application/pdf");
    expect([...proof.data]).toEqual([...pdf]);
    yield* rpc.setProofForCustomer({ despatchNo, customerMaySee: false });
    expect((yield* shipment).hasProof).toBe(false);
  });

  it("won't ship until whoever ships says the customer was told and invoiced first", function* () {
    const { customerCode, addressId, lineId, ship } = yield* stockedLine();
    // The customer asks for one, the ship-to for the other: both hold.
    yield* rpc.updateCustomer({ code: customerCode, notifyBeforeShipping: true });
    yield* update("delivery_addresses", { id: addressId }, { invoiceBeforeShipping: true });
    const [ready] = yield* rpc.listDespatchableLines({ customerCode });
    expect(ready).toMatchObject({ notifyBeforeShipping: true, invoiceBeforeShipping: true });

    yield* ship().pipe(refusedAs("ValidationFailed", "Tell the customer"));
    yield* ship({ customerNotified: true }).pipe(refusedAs("ValidationFailed", "the invoice"));
    const answers = { customerNotified: true, invoiceSentFirst: true };
    expect(yield* ship(answers)).toMatchObject(answers);

    // A draft can be prepared before anyone is told; it is confirming it that ships.
    const lines = [{ salesOrderLineId: lineId, quantity: 10 }];
    const draft = yield* rpc.createDraftDespatch({ customerCode, lines });
    expect(draft).toMatchObject({ notifyBeforeShipping: true, invoiceBeforeShipping: true });
    const { draftNo } = draft;
    yield* rpc
      .confirmDraftDespatch({ draftNo, customerNotified: true })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc.confirmDraftDespatch({ draftNo, ...answers });
  });

  it("gives the driver the ship-to's note, else the customer's, unless one is typed", function* () {
    const { customerCode, addressId, ship } = yield* stockedLine();
    yield* rpc.updateCustomer({ code: customerCode, driverNote: "ZZ mind the dog" });
    expect((yield* ship()).driverNote).toBe("ZZ mind the dog");
    const siteNote = { driverNote: "ZZ low wire, call 519-555-0142" };
    yield* update("delivery_addresses", { id: addressId }, siteNote);
    const { despatchNo, driverNote } = yield* ship();
    expect(driverNote).toBe("ZZ low wire, call 519-555-0142");
    expect((yield* ship({ driverNote: "" })).driverNote).toBe("");

    // Whoever may not see contacts gets it without the number, on the BOL and the trip.
    const floor = asRoles(["shopfloor"]);
    expect((yield* rpc.getDespatch({ despatchNo }).pipe(floor)).driverNote).not.toContain("555");
    const { tripNo } = yield* newTrip(day("2033-04-06"), yield* newTruck());
    yield* rpc.setTripStops({ tripNo, stops: [{ despatchNo }] });
    const sheet = yield* rpc.getTrip({ tripNo });
    expect(sheet.stops[0]!.driverNote).toBe("ZZ low wire, call 519-555-0142");
    const theirs = yield* rpc.getTrip({ tripNo }).pipe(floor);
    expect(theirs.stops[0]!.driverNote).not.toContain("555");
  });

  it("keeps how a line sits on its pallets, on the BOL and its invoice", function* () {
    const { customerCode, partId, lineId } = yield* stockedLine(40);
    yield* intoStock(partId, 60);
    const ship = (
      quantity: number,
      line: NonNullable<Parameters<typeof shipLines>[1][number][2]> = {},
      bol: Parameters<typeof shipLines>[2] = {},
    ) => shipLines(customerCode, [[lineId, quantity, line]], bol);
    const typed = [
      { pallets: 3, quantity: 6 },
      { pallets: 1, quantity: 7 },
    ];
    yield* ship(20, { palletGroups: typed }).pipe(refusedAs("ValidationFailed"));
    const made = yield* ship(25, { palletGroups: typed });
    expect(made.lines[0]).toMatchObject({ palletCount: 4, palletGroups: typed });
    expect(yield* rpc.getInvoice({ invoiceNo: made.invoiceNo! })).toMatchObject({
      stillages: 4,
      lines: [{ palletGroups: typed }],
    });

    // Counted again, a breakdown that no longer makes the count is dropped.
    const recounted = yield* rpc.correctDespatch({
      despatchNo: made.despatchNo,
      linePallets: [{ despatchLineId: made.lines[0]!.id, palletCount: 5 }],
    });
    expect(recounted.lines[0]).toMatchObject({ palletCount: 5, palletGroups: [] });

    // With nothing typed, the stock pallets say it, unless the count says otherwise.
    expect((yield* ship(35)).lines[0]!.palletGroups).toEqual([
      { pallets: 1, quantity: 20 },
      { pallets: 1, quantity: 15 },
    ]);
    expect((yield* ship(20, {}, { palletCount: 3 })).lines[0]!.palletGroups).toEqual([]);
  });

  it.rolledBack(
    "marks an invoice to the United States with its origin, maker and pallet weight",
    function* () {
      const line = yield* stockedLine();
      yield* rpc.updateCompanySettings({
        usInvoiceOrigin: "Product of Canada",
        usInvoiceMaker: "Manufactured by ZZ Boxes",
      });
      const invoiced = Effect.gen(function* () {
        const { invoiceNo } = yield* line.ship({ palletCount: 2, grossWeight: 501 });
        return yield* rpc.getInvoice({ invoiceNo: invoiceNo! });
      });
      const moveTo = (region: string, country: string) =>
        update("delivery_addresses", { id: line.addressId }, { region, country });
      // In Canada there is nothing to say.
      expect(yield* invoiced).toMatchObject({
        weightPerPallet: null,
        lines: [{ originMarks: [] }],
      });

      yield* moveTo("NY", "US");
      const marked = {
        weightPerPallet: 250.5,
        lines: [{ originMarks: ["Product of Canada", "Manufactured by ZZ Boxes"] }],
      };
      const abroad = yield* invoiced;
      expect(abroad).toMatchObject(marked);

      // Issued, it goes by the address it was issued with.
      yield* rpc.issueInvoices({ invoiceNos: [abroad.invoiceNo] });
      yield* moveTo("BC", "CA");
      expect(yield* rpc.getInvoice({ invoiceNo: abroad.invoiceNo })).toMatchObject(marked);
      yield* moveTo("NY", "US");

      // Bought in from elsewhere, it is that country's, and we didn't make it.
      yield* update("spec_versions", { id: line.specVersionId }, { boughtIn: true });
      yield* update("specs", { id: line.specId }, { originCountry: "MX" });
      expect((yield* invoiced).lines[0]!.originMarks).toEqual(["Product of Mexico"]);
    },
  );

  it.rolledBack("lists late order lines nobody is making beside the late jobs", function* () {
    const asOf = businessDate();
    // Long ago, and far too late, so each heads its list whatever else is there.
    const past = yield* orderLine("1990-01-02");
    const coming = yield* orderLine(addDays(asOf, 5));
    const { poNo } = yield* boughtFor(coming, "company", addDays(asOf, 20_005));
    const fine = yield* orderLine(addDays(asOf, 5));
    yield* boughtFor(fine, "company", addDays(asOf, 4));

    const lists = rpc.jobsAtRisk({ asOf });
    const before = yield* lists;
    const overdue = before.overdueLines!.rows.find((l) => l.orderNo === past.orderNo);
    expect(overdue).toMatchObject({ dueOn: "1990-01-02", outstanding: 100, poNo: null });
    const ahead = before.willBeLateLines!.rows;
    expect(ahead.find((l) => l.orderNo === coming.orderNo)).toMatchObject({
      poNo,
      daysLate: 20_000,
    });
    expect(ahead.map((l) => l.orderNo)).not.toContain(fine.orderNo);

    // Once a job makes it, the job is what is late.
    const job = { salesOrderLineId: past.lineId, dueOn: "1990-01-02" };
    const woNo = yield* jobWithoutSteps(past.partId, job);
    const after = yield* lists;
    expect(after.overdueLines!.rows.map((l) => l.orderNo)).not.toContain(past.orderNo);
    expect(after.overdue.rows.map((j) => j.woNo)).toContain(woNo);
  });

  it("says what a load tag needs for a pallet no job made", function* () {
    const palletOf = (partId: number) =>
      sql<{ id: number }>`SELECT id FROM pallets WHERE part_id = ${partId}`.pipe(
        Effect.map(([pallet]) => pallet!.id),
      );
    const line = yield* orderLine();
    yield* update("sales_orders", { orderNo: line.orderNo }, { customerPo: "PO-ZZ7" });
    const { poNo, poLineId } = yield* boughtFor(line, "company");
    yield* rpc.receiveGoods({ poNo, lines: [{ poLineId, quantity: 100 }] });
    const bought = yield* palletOf(line.partId);
    const counted = yield* palletOf((yield* stockedLine(30)).partId);
    const tags = yield* rpc.listLoadTags({ palletIds: [counted, 2_000_000_000, bought] });
    // In the order asked for, and one that is gone is left out.
    expect(tags).toMatchObject([
      { palletId: counted, quantity: 30, woNo: null, orderNo: null },
      // Bought for an order, it is that order's.
      {
        palletId: bought,
        quantity: 100,
        woNo: null,
        orderNo: line.orderNo,
        customerPo: "PO-ZZ7",
        deliverTo: "ZZ Site 1",
      },
    ]);
  });
});
