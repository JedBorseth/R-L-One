import { expect } from "@effect/vitest";
import { type CustomerCode, dateText, type IsoDate, notOnTimeText } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { ORDER_IMPORT_USER_ID } from "../src/orderline-import/importUser.ts";
import { boughtFor, orderToSite } from "./office-records.ts";
import { intoStock, shipLines } from "./records.ts";
import { refusedAs, rpc, sql, suite, takeNumbers, update } from "./support.ts";
import { handedOver, newTrip, newTruck } from "./transport-records.ts";

/**
 * What a load is billed for, and what its papers say (docs/transport.md, "Shipped direct" and
 * "Not delivered yet"): drop-ships by what the supplier delivered, freight somebody else pays, an
 * address changed since, and "on time" by the day the goods were accepted.
 */

/** Today in the plant's time zone, moved by `days`. */
const day = (days = 0) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver" }).format();
  return new Date(Date.parse(`${today}T12:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10) as IsoDate;
};

/** An order line of 1,000 at 2.00, delivered to a named address and taxed at 10%. */
const order = (dueOn: IsoDate = day(), quantity = 1000) =>
  orderToSite(
    { orderType: "bought_in", quantity, price: 2, dueOn },
    { taxPct: 10, address: { name: "ZZ Dock", city: "ZZ Town" } },
  );
type Order = Effect.Success<ReturnType<typeof order>>;

/** The PO whose supplier delivers the whole order line straight to the customer, and has it. */
const supplierPo = (line: Order) =>
  boughtFor(line).pipe(
    Effect.tap(({ poNo }) => rpc.recordPurchaseOrderSent({ poNo, method: "phone" })),
  );

type Despatch = Parameters<typeof shipLines>[2];

const shipDirect = (
  line: Order,
  quantity: number,
  more: Despatch & { completeLine?: true } = {},
) => {
  const { completeLine, ...bol } = more;
  const direct = { dropShip: true, ...(completeLine && { completeLine }) };
  return shipLines(line.customerCode, [[line.lineId, quantity, direct]], bol);
};

/** The invoice of a BOL, as it reads now. */
const invoiceOf = (bol: { readonly invoiceNo: number | null }) =>
  rpc.getInvoice({ invoiceNo: bol.invoiceNo! });

const received = (po: { poNo: number; poLineId: number }, quantity: number, markComplete = false) =>
  rpc.receiveGoods({
    poNo: po.poNo,
    directToCustomer: true,
    lines: [{ poLineId: po.poLineId, quantity, markComplete, acceptCompleteLine: true }],
  });

suite("what a load is billed for", (it) => {
  it("bills a drop-ship for what the supplier delivered, not what was ordered", function* () {
    const line = yield* order();
    const po = yield* supplierPo(line);
    const bol = yield* shipDirect(line, 1000);
    const invoice = invoiceOf(bol);
    expect(yield* invoice).toMatchObject({
      goodsTotal: 2000,
      notDelivered: { kind: "supplier_waiting", poNo: po.poNo },
    });

    // Part of it, with the rest still to come: billed as shipped, but the invoice says so.
    yield* received(po, 500);
    expect(yield* invoice).toMatchObject({
      goodsTotal: 2000,
      notDelivered: {
        kind: "supplier_part",
        arrived: [{ despatchLineId: bol.lines[0]!.id, delivered: 500 }],
      },
    });

    // The supplier sends 800 in all and the line is closed.
    const last = yield* received(po, 300, true);
    expect(yield* invoice).toMatchObject({
      goodsTotal: 1600,
      taxTotal: 160,
      total: 1760,
      notDelivered: null,
      deliveryProblem: null,
      lines: [{ quantity: 800, raisedQuantity: 1000 }],
    });
    expect(yield* rpc.getDespatch({ despatchNo: bol.despatchNo })).toMatchObject({
      deliveryProblem: {
        outcome: "short",
        note: `Supplier sent 800 of 1000 on PO ${po.poNo}`,
        handled: "invoice",
      },
    });
    const [why] = yield* rpc.listInvoiceAmendments({ invoiceNo: bol.invoiceNo! });
    expect(why).toMatchObject({
      field: "quantity",
      oldValue: "1000",
      newValue: "800",
      reason: `PO ${po.poNo} was closed with 800 of the 1000 shipped received`,
    });

    // Booked by mistake: the line is open again, and it bills what shipped until it closes.
    yield* rpc.cancelGoodsReceipt({ grnNo: last.grnNo, reason: "ZZ wrong PO" });
    expect(yield* invoice).toMatchObject({ goodsTotal: 2000, taxTotal: 200 });
    yield* received(po, 500);
    expect(yield* invoice).toMatchObject({ goodsTotal: 2000, notDelivered: null });
  });

  it("closing the PO by hand bills what came, and a person's own figure stands", function* () {
    const line = yield* order();
    const po = yield* supplierPo(line);
    const bol = yield* shipDirect(line, 1000);
    const invoice = invoiceOf(bol);
    yield* received(po, 800);
    // Lowered by hand while the PO was open, below what came.
    yield* rpc.updatePendingInvoice({
      invoiceNo: bol.invoiceNo! as never,
      quantityReason: "ZZ 100 were damaged",
      lines: [{ invoiceLineId: (yield* invoice).lines[0]!.id, quantity: 700 }],
    });
    yield* rpc.completePurchaseOrderLine({ id: po.poLineId });
    expect(yield* invoice).toMatchObject({ goodsTotal: 1400, deliveryProblem: null });
    // The supplier is asked for the 200 that never came.
    const { customerCode } = line;
    expect((yield* rpc.pageDespatches({ customerCode, openProblem: true })).rows).toEqual([]);

    // Nobody booked a receipt: closing the PO says nothing of what arrived.
    const unbooked = yield* order();
    const quiet = yield* supplierPo(unbooked);
    const sent = yield* shipDirect(unbooked, 1000);
    yield* rpc.completePurchaseOrderLine({ id: quiet.poLineId });
    expect(yield* invoiceOf(sent)).toMatchObject({
      goodsTotal: 2000,
      notDelivered: { kind: "supplier_unrecorded" },
    });
  });

  it("asks for a credit once the invoice was issued, and shares a receipt over BOLs", function* () {
    const line = yield* order();
    const po = yield* supplierPo(line);
    const first = yield* shipDirect(line, 400);
    const second = yield* shipDirect(line, 600);
    yield* rpc.issueInvoices({ invoiceNos: [second.invoiceNo!] });
    yield* received(po, 700, true);
    // The first load is whole; the second is short by 300 and was issued already.
    expect(yield* invoiceOf(first)).toMatchObject({ goodsTotal: 800, deliveryProblem: null });
    expect(yield* invoiceOf(second)).toMatchObject({
      goodsTotal: 1200,
      deliveryProblem: {
        outcome: "short",
        shortLines: [{ despatchLineId: second.lines[0]!.id, delivered: 300 }],
      },
    });
    const { undelivered } = yield* rpc.getSalesOrder({ orderNo: line.orderNo });
    expect(undelivered).toMatchObject([
      { despatchNo: second.despatchNo, shipped: 600, missing: 300 },
    ]);
  });

  it("ships direct no more than a closed PO delivered", function* () {
    const line = yield* order();
    const po = yield* supplierPo(line);
    yield* received(po, 800, true);
    const [ready] = yield* rpc.listDespatchableLines({ customerCode: line.customerCode });
    expect(ready!.dropShipSupply).toMatchObject({ poNo: po.poNo, notSent: false, delivered: 800 });
    yield* shipDirect(line, 1000).pipe(refusedAs("ValidationFailed"));
    const bol = yield* shipDirect(line, 800, { completeLine: true });
    expect(yield* invoiceOf(bol)).toMatchObject({
      goodsTotal: 1600,
      deliveryProblem: null,
      notDelivered: null,
    });
  });

  it("won't ship direct from a supplier who was not sent the PO, unless told they have", function* () {
    const line = yield* order();
    const po = yield* boughtFor(line);
    const [ready] = yield* rpc.listDespatchableLines({ customerCode: line.customerCode });
    expect(ready!.dropShipSupply).toMatchObject({ notSent: true, delivered: null });
    yield* shipDirect(line, 1000).pipe(
      refusedAs("ValidationFailed", `PO ${po.poNo} has not been sent to`),
    );
    const bol = yield* shipDirect(line, 1000, { supplierHasOrder: true });
    expect(bol.supplierDelivers).toBe(true);
    expect((yield* invoiceOf(bol)).notDelivered).toMatchObject({
      kind: "supplier_not_sent",
      poNo: po.poNo,
    });
    // No truck of ours waits for it.
    const board = yield* rpc.getTripBoard({ date: bol.despatchDate });
    expect(board.waiting.map((s) => s.despatchNo)).not.toContain(bol.despatchNo);
    // The customer rings to say it came: recorded without a trip, though we'd use our truck.
    yield* rpc.recordDeliveryWithoutTrip(handedOver(bol.despatchNo));
    expect((yield* invoiceOf(bol)).notDelivered).toBeNull();
  });
});

/** A BOL of the whole line out of stock. */
const shipStock = ({ customerCode, partId, lineId }: Order, more: Despatch = {}) =>
  intoStock(partId, 1000).pipe(Effect.andThen(shipLines(customerCode, [[lineId, 1000]], more)));

const recordedAs = (despatchNo: number, outcome: "delivered" | "refused" | "not_delivered") =>
  rpc.recordDeliveryWithoutTrip(
    handedOver(
      despatchNo,
      outcome === "delivered" ? {} : { outcome, receiverName: "", note: "ZZ wrong dock" },
    ),
  );

suite("what a load's papers say", (it) => {
  it("says on a pending invoice where goods not delivered are", function* () {
    const kindOf = (bol: { readonly invoiceNo: number | null }) =>
      Effect.map(invoiceOf(bol), (invoice) => invoice.notDelivered?.kind ?? null);

    const pickup = yield* shipStock(yield* order(), { deliveryMethod: "pickup" });
    expect(yield* kindOf(pickup)).toBe("pickup");
    yield* recordedAs(pickup.despatchNo, "delivered");
    expect(yield* kindOf(pickup)).toBeNull();

    const carrier = yield* shipStock(yield* order(), { deliveryMethod: "carrier" });
    expect(yield* kindOf(carrier)).toBe("carrier");
    yield* rpc.setProofOnFile({ despatchNos: [carrier.despatchNo], onFile: true });
    expect(yield* kindOf(carrier)).toBeNull();

    const truck = yield* shipStock(yield* order(), { deliveryMethod: "own_truck" });
    expect(yield* kindOf(truck)).toBe("no_trip");
    const { tripNo } = yield* newTrip(day(), yield* newTruck());
    yield* rpc.setTripStops({ tripNo, stops: [{ despatchNo: truck.despatchNo }] });
    expect((yield* invoiceOf(truck)).notDelivered).toMatchObject({ kind: "trip_planned", tripNo });
    yield* rpc.setTripStatus({ tripNo, status: "dispatched" });
    expect(yield* kindOf(truck)).toBe("trip_out");
    yield* rpc.setTripStatus({ tripNo, status: "done" });
    expect(yield* kindOf(truck)).toBe("trip_unrecorded");
    // Issued, it is too late to say.
    yield* rpc.issueInvoices({ invoiceNos: [truck.invoiceNo!] });
    expect(yield* kindOf(truck)).toBeNull();
  });

  it("wants a reason to bill freight somebody else pays", function* () {
    const line = yield* order();
    const freight = { description: "ZZ Freight", amount: 95 };
    yield* shipStock(line, { deliveryMethod: "carrier", freightTerms: "collect", freight }).pipe(
      refusedAs("ValidationFailed", "the customer pays the carrier"),
    );
    const { despatchNo } = yield* shipStock(line, {
      deliveryMethod: "carrier",
      freightTerms: "collect",
    });
    const set = (reason?: { readonly freightReason: string }) =>
      rpc.setDespatchFreight({ despatchNo, freight, ...reason });
    yield* set().pipe(refusedAs("ValidationFailed"));
    yield* set({ freightReason: "  " }).pipe(refusedAs("ValidationFailed"));
    expect(yield* set({ freightReason: "ZZ they asked us to arrange it" })).toMatchObject({
      freight: { amount: 95 },
      freightReason: "ZZ they asked us to arrange it",
    });
    // Taken off, its reason goes too.
    const off = yield* rpc.setDespatchFreight({ despatchNo, freight: null });
    expect(off).toMatchObject({ freight: null, freightReason: "" });

    // Billed as Prepaid, then the terms change: the same question.
    const prepaid = yield* shipStock(yield* order(), {
      deliveryMethod: "carrier",
      freightTerms: "prepaid",
      freight,
    });
    const change = { despatchNo: prepaid.despatchNo, freightTerms: "third_party" as const };
    yield* rpc.setDespatchDelivery(change).pipe(refusedAs("ValidationFailed"));
    expect(yield* rpc.setDespatchDelivery({ ...change, freightReason: "ZZ agreed" })).toMatchObject(
      { freightTerms: "third_party", freightReason: "ZZ agreed" },
    );

    // Whoever issues the invoice is told, and why it is billed.
    const invoice = invoiceOf(prepaid);
    const said = { despatchNo: prepaid.despatchNo, freightTerms: "third_party" };
    expect((yield* invoice).freightOthersPay).toEqual({ ...said, reason: "ZZ agreed" });
    // Billed before anyone was asked why: told all the same, until the freight comes off.
    yield* update("despatch_notes", { despatchNo: prepaid.despatchNo }, { freightReason: "" });
    expect((yield* invoice).freightOthersPay).toEqual({ ...said, reason: "" });
    yield* rpc.setDespatchFreight({ despatchNo: prepaid.despatchNo, freight: null });
    expect((yield* invoice).freightOthersPay).toBeNull();
  });

  it("keeps the address a load went to when it changes afterwards", function* () {
    const line = yield* order(day(), 2000);
    const gone = yield* shipStock(line, { deliveryMethod: "carrier" });
    const here = yield* shipStock(line, { deliveryMethod: "carrier" });
    yield* recordedAs(gone.despatchNo, "delivered");
    const moved = { addressLines: ["2 ZZ New Road"], city: "ZZ City" };
    yield* update("delivery_addresses", { id: line.addressId }, moved);
    expect(yield* rpc.getDespatch({ despatchNo: gone.despatchNo })).toMatchObject({
      deliveryAddress: { name: "ZZ Dock", addressLines: ["1 ZZ Road"], city: "ZZ Town" },
      addressChangedSince: true,
    });
    // The one still to go goes to the new address.
    expect(yield* rpc.getDespatch({ despatchNo: here.despatchNo })).toMatchObject({
      deliveryAddress: moved,
      addressChangedSince: false,
    });
    // Its invoice names where the goods went too, before it is issued and after.
    const invoice = invoiceOf(gone);
    const went = { deliveryAddress: { lines: ["1 ZZ Road"], city: "ZZ Town" } };
    expect(yield* invoice).toMatchObject(went);
    yield* rpc.issueInvoices({ invoiceNos: [gone.invoiceNo!] });
    expect(yield* invoice).toMatchObject(went);
    // Changed again, it keeps the first.
    yield* update("delivery_addresses", { id: line.addressId }, { city: "ZZ Third" });
    const kept = (yield* rpc.getDespatch({ despatchNo: gone.despatchNo })).deliveryAddress;
    expect(kept).toMatchObject({ city: "ZZ Town" });
  });

  // Rolled back: a load nobody took tells staff, whom other tests count the notifications of.
  it("keeps the address a drop-ship went to once the supplier delivered it", function* () {
    const line = yield* order(day(), 2000);
    const po = yield* supplierPo(line);
    // Both ship today; the supplier's receipt covers the first.
    const arrived = yield* shipDirect(line, 1000);
    const waiting = yield* shipDirect(line, 1000);
    yield* received(po, 1000);
    yield* update("delivery_addresses", { id: line.addressId }, { city: "ZZ City" });
    expect(yield* rpc.getDespatch({ despatchNo: arrived.despatchNo })).toMatchObject({
      deliveryAddress: { city: "ZZ Town" },
      addressChangedSince: true,
    });
    expect(yield* rpc.getDespatch({ despatchNo: waiting.despatchNo })).toMatchObject({
      deliveryAddress: { city: "ZZ City" },
      addressChangedSince: false,
    });
  });

  it.rolledBack("judges on time by the day the goods were accepted", function* () {
    yield* takeNumbers;
    /** How a BOL's row was judged, and what it says of why, in words. */
    const judged = ({ despatchNo }: { readonly despatchNo: number }) =>
      Effect.map(rpc.listDespatchHistory({ despatchNo }), ([row]) => ({
        timing: row!.timing,
        daysLate: row!.daysLate,
        why: row!.why ? notOnTimeText(row!.why) : null,
      }));
    const ship = (
      dueOn: IsoDate,
      despatchDate: IsoDate,
      deliveryMethod: "carrier" | "pickup" | "own_truck" = "carrier",
    ) => Effect.flatMap(order(dueOn), (line) => shipStock(line, { deliveryMethod, despatchDate }));
    const onTime = { timing: "on_time", daysLate: 0 };
    const notDelivered = { timing: "not_delivered", daysLate: null };

    // A carrier took it, and never tells us when it arrives: by the day it left.
    const carried = yield* ship(day(-2), day(-2));
    expect(yield* judged(carried)).toEqual({ ...onTime, why: null });
    const dayAfter = yield* ship(day(-2), day(-1));
    expect((yield* judged(dayAfter)).why).toBe("Shipped after it was due");
    const ahead = yield* ship(day(3), day());
    expect(yield* judged(ahead)).toMatchObject({ timing: "early", daysLate: -3 });
    // A pickup or our own truck, and nobody said they have it: late once its day has passed.
    const driven = yield* ship(day(-2), day(-2), "own_truck");
    const twoLate = { timing: "late", daysLate: 2 };
    expect(yield* judged(driven)).toEqual({ ...twoLate, why: "On no trip yet" });
    const quiet = yield* ship(day(-2), day(-2), "pickup");
    expect(yield* judged(quiet)).toEqual({ ...twoLate, why: "Not collected yet" });
    // Its signed copy is on file: it arrived, and the day it left is the best we know.
    yield* rpc.setProofOnFile({ despatchNos: [quiet.despatchNo], onFile: true });
    expect(yield* judged(quiet)).toMatchObject(onTime);
    // Recorded all the same, a carrier's delivery takes over: today, two days late.
    const late = yield* ship(day(-2), day(-2));
    yield* recordedAs(late.despatchNo, "delivered");
    expect(yield* judged(late)).toEqual({ ...twoLate, why: `Arrived ${dateText(day())}` });
    const refused = yield* ship(day(-2), day(-2));
    yield* recordedAs(refused.despatchNo, "refused");
    expect(yield* judged(refused)).toEqual({
      ...notDelivered,
      why: expect.stringMatching(/^Refused: ZZ/),
    });
    // Brought back: not delivered while its day is to come, late once it has passed.
    const back = yield* ship(day(), day());
    yield* recordedAs(back.despatchNo, "not_delivered");
    expect(yield* judged(back)).toEqual({
      ...notDelivered,
      why: expect.stringMatching(/^Came back: ZZ[^.]*$/),
    });
    const overdue = yield* ship(day(-3), day(-3));
    yield* recordedAs(overdue.despatchNo, "not_delivered");
    expect(yield* judged(overdue)).toMatchObject({ timing: "late", daysLate: 3 });

    const counts = ({ customerCode }: { readonly customerCode: string }) =>
      rpc.despatchTimingCounts({ customerCode: customerCode as CustomerCode });
    expect(yield* counts(overdue)).toEqual({
      early: 0,
      onTime: 0,
      late: 1,
      notDelivered: 0,
      share: { onTime: 0, counted: 1, carriedOver: 0, started: true },
    });

    // Not gone yet, or a carrier's dated ahead: neither early nor on time.
    for (const [deliveryMethod, leaves] of [
      ["own_truck", day()],
      ["pickup", day()],
      ["carrier", day(5)],
    ] as const) {
      const line = yield* order(day(8));
      const here = yield* shipStock(line, { deliveryMethod, despatchDate: leaves });
      expect(yield* judged(here)).toMatchObject(notDelivered);
      // Not due yet, so it is left out of the share.
      expect(yield* counts(line)).toMatchObject({
        early: 0,
        notDelivered: 1,
        share: { onTime: 0, counted: 0, carriedOver: 0, started: true },
      });
      if (deliveryMethod === "own_truck") continue;
      // Collected, or delivered, today: early by the day it was, not by its ship date.
      yield* recordedAs(here.despatchNo, "delivered");
      expect(yield* judged(here)).toMatchObject({ timing: "early", daysLate: -8 });
    }
    // A cancelled BOL never goes, so it is never late.
    const dropped = yield* ship(day(-2), day(-2));
    yield* rpc.cancelDespatch({ despatchNo: dropped.despatchNo, reason: "ZZ wrong note" });
    const [cancelled] = yield* rpc.listDespatchHistory({
      despatchNo: dropped.despatchNo,
      includeCancelled: true,
    });
    expect(cancelled!.timing).toBe("not_delivered");

    // Brought from the old system, which recorded no deliveries: by the day it left.
    const old = yield* ship(day(-2), day(-3), "own_truck");
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified)
      VALUES (${ORDER_IMPORT_USER_ID}, 'ZZ Import', 'zz-import@rlpackaging.ca', true)
      ON CONFLICT (id) DO NOTHING
    `;
    const imported = { createdBy: ORDER_IMPORT_USER_ID };
    yield* update("despatch_notes", { despatchNo: old.despatchNo }, imported);
    expect(yield* judged(old)).toMatchObject({ timing: "early", daysLate: -1 });

    // Shipped direct: the day the customer had it, whatever day the BOL was made.
    const line = yield* order(day(-1));
    const po = yield* supplierPo(line);
    const direct = yield* shipDirect(line, 1000);
    expect(yield* judged(direct)).toEqual({
      timing: "late",
      daysLate: 1,
      why: `Nothing received on PO ${po.poNo}`,
    });
    yield* rpc.receiveGoods({
      poNo: po.poNo,
      directToCustomer: true,
      receivedOn: day(-1),
      lines: [{ poLineId: po.poLineId, quantity: 1000 }],
    });
    expect(yield* judged(direct)).toMatchObject(onTime);

    // Due later, it is not early until the supplier's delivery is booked, all that is to come.
    const later = yield* order(day(4));
    const laterPo = yield* supplierPo(later);
    const early = yield* shipDirect(later, 1000);
    expect(yield* judged(early)).toMatchObject(notDelivered);
    yield* received(laterPo, 500);
    expect(yield* judged(early)).toEqual({
      ...notDelivered,
      why: `Only part received on PO ${laterPo.poNo}`,
    });
    expect((yield* rpc.getDespatch({ despatchNo: early.despatchNo })).lines[0]).toMatchObject({
      openSupplierPoNo: laterPo.poNo,
      supplierArrived: 500,
    });
    yield* received(laterPo, 300, true);
    expect(yield* judged(early)).toMatchObject({ timing: "early", daysLate: -4 });
  });
});
