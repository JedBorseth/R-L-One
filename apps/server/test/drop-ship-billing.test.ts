import { expect, layer } from "@effect/vitest";
import { dateText, type IsoDate, notOnTimeText, RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { ORDER_IMPORT_USER_ID } from "../src/orderline-import/importUser.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, rolledBack, takeNumbers, testLayer, zz } from "./support.ts";

/**
 * What a load is billed for, and what its papers say (docs/transport.md, "Shipped direct" and
 * "Not delivered yet"): drop-ships by what the supplier delivered, freight somebody else pays, an
 * address changed since, and "on time" by the day the goods were accepted.
 */

const makeClient = RpcTest.makeClient(RlOneRpcs);
type Client = Effect.Success<typeof makeClient>;

/** Today in the plant's time zone, moved by `days`. */
const day = (days = 0) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver" }).format();
  return new Date(Date.parse(`${today}T12:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10) as IsoDate;
};

/** An order line of 1,000 at 2.00, delivered to a named address and taxed at 10%. */
const order = (dueOn: IsoDate = day(), quantity = 1000) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 10 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const [address] = yield* sql<{ id: number }>`
      INSERT INTO delivery_addresses (customer_code, number, name, address_lines, city, region)
      VALUES (${customerCode}, 1, 'ZZ Dock', ${["1 ZZ Road"]}, 'ZZ Town', 'BC') RETURNING id
    `;
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, delivery_address_id)
      VALUES (${orderNo}, ${customerCode}, ${address!.id})
    `;
    const [line] = yield* sql<{ id: number }>`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'bought_in', ${quantity}, 2, ${dueOn}::date) RETURNING id
    `;
    return { customerCode, partId, orderNo, lineId: line!.id, addressId: address!.id };
  }).pipe(Effect.orDie);
type Order = Effect.Success<ReturnType<typeof order>>;

/** The PO whose supplier delivers the whole order line straight to the customer. */
const supplierPo = (client: Client, line: Order, sent = true) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const supplierCode = yield* fixtures.supplier(zz("S"));
    const poNo = yield* (yield* Sequences).next("purchase");
    yield* sql`
      INSERT INTO purchase_orders (po_no, type, category, supplier_code, deliver_to,
                                   customer_delivery_address_id, sales_order_no)
      VALUES (${poNo}, 'back_to_back', 'bought_in', ${supplierCode}, 'customer',
              ${line.addressId}, ${line.orderNo})
    `;
    const [po] = yield* sql<{ id: number }>`
      INSERT INTO purchase_order_lines (po_no, line_no, part_id, quantity, sales_order_line_id,
                                        due_on)
      SELECT ${poNo}, 1, part_id, quantity, id, due_on FROM sales_order_lines
      WHERE id = ${line.lineId} RETURNING id
    `;
    if (sent) yield* client.recordPurchaseOrderSent({ poNo, method: "phone" });
    return { poNo, poLineId: po!.id };
  }).pipe(Effect.orDie);

const shipDirect = (
  client: Client,
  line: Order,
  quantity: number,
  more: { readonly supplierHasOrder?: boolean; readonly completeLine?: boolean } = {},
) => {
  const { completeLine, ...answers } = more;
  return client.createDespatch({
    customerCode: line.customerCode as never,
    ...answers,
    lines: [
      {
        salesOrderLineId: line.lineId,
        quantity,
        dropShip: true,
        ...(completeLine ? { completeLine } : {}),
      },
    ],
  });
};

const received = (
  client: Client,
  po: { poNo: number; poLineId: number },
  quantity: number,
  markComplete = false,
) =>
  client.receiveGoods({
    poNo: po.poNo,
    directToCustomer: true,
    lines: [{ poLineId: po.poLineId, quantity, markComplete, acceptCompleteLine: true }],
  });

layer(testLayer(RpcHandlers), { timeout: 60_000 })("what a load is billed for", (it) => {
  it.effect("bills a drop-ship for what the supplier delivered, not what was ordered", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const line = yield* order();
      const po = yield* supplierPo(client, line);
      const bol = yield* shipDirect(client, line, 1000);
      const invoice = client.getInvoice({ invoiceNo: bol.invoiceNo! });
      expect(yield* invoice).toMatchObject({
        goodsTotal: 2000,
        notDelivered: { kind: "supplier_waiting", poNo: po.poNo },
      });

      // Part of it, with the rest still to come: billed as shipped, but the invoice says so.
      yield* received(client, po, 500);
      expect(yield* invoice).toMatchObject({
        goodsTotal: 2000,
        notDelivered: {
          kind: "supplier_part",
          arrived: [{ despatchLineId: bol.lines[0]!.id, delivered: 500 }],
        },
      });

      // The supplier sends 800 in all and the line is closed.
      const last = yield* received(client, po, 300, true);
      expect(yield* invoice).toMatchObject({
        goodsTotal: 1600,
        taxTotal: 160,
        total: 1760,
        notDelivered: null,
        deliveryProblem: null,
      });
      expect((yield* invoice).lines[0]).toMatchObject({ quantity: 800, raisedQuantity: 1000 });
      expect((yield* client.getDespatch({ despatchNo: bol.despatchNo })).deliveryProblem).toEqual(
        expect.objectContaining({
          outcome: "short",
          note: `Supplier sent 800 of 1000 on PO ${po.poNo}`,
          handled: "invoice",
        }),
      );
      const [why] = yield* client.listInvoiceAmendments({ invoiceNo: bol.invoiceNo! });
      expect(why).toMatchObject({
        field: "quantity",
        oldValue: "1000",
        newValue: "800",
        reason: `PO ${po.poNo} was closed with 800 of the 1000 shipped received`,
      });

      // Booked by mistake: the line is open again, and it bills what shipped until it closes.
      yield* client.cancelGoodsReceipt({ grnNo: last.grnNo, reason: "ZZ wrong PO" });
      expect(yield* invoice).toMatchObject({ goodsTotal: 2000, taxTotal: 200 });
      yield* received(client, po, 500);
      expect(yield* invoice).toMatchObject({ goodsTotal: 2000, notDelivered: null });
    }),
  );

  it.effect("closing the PO by hand bills what came, and a person's own figure stands", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const line = yield* order();
      const po = yield* supplierPo(client, line);
      const bol = yield* shipDirect(client, line, 1000);
      const invoice = client.getInvoice({ invoiceNo: bol.invoiceNo! });
      yield* received(client, po, 800);
      // Lowered by hand while the PO was open, below what came.
      yield* client.updatePendingInvoice({
        invoiceNo: bol.invoiceNo! as never,
        quantityReason: "ZZ 100 were damaged",
        lines: [{ invoiceLineId: (yield* invoice).lines[0]!.id, quantity: 700 }],
      });
      yield* client.completePurchaseOrderLine({ id: po.poLineId });
      expect(yield* invoice).toMatchObject({ goodsTotal: 1400, deliveryProblem: null });
      // The supplier is asked for the 200 that never came.
      const { rows } = yield* client.pageDespatches({
        customerCode: line.customerCode as never,
        openProblem: true,
      });
      expect(rows).toEqual([]);

      // Nobody booked a receipt: closing the PO says nothing of what arrived.
      const unbooked = yield* order();
      const quiet = yield* supplierPo(client, unbooked);
      const sent = yield* shipDirect(client, unbooked, 1000);
      yield* client.completePurchaseOrderLine({ id: quiet.poLineId });
      expect(yield* client.getInvoice({ invoiceNo: sent.invoiceNo! })).toMatchObject({
        goodsTotal: 2000,
        notDelivered: { kind: "supplier_unrecorded" },
      });
    }),
  );

  it.effect("asks for a credit once the invoice was issued, and shares a receipt over BOLs", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const line = yield* order();
      const po = yield* supplierPo(client, line);
      const first = yield* shipDirect(client, line, 400);
      const second = yield* shipDirect(client, line, 600);
      yield* client.issueInvoices({ invoiceNos: [second.invoiceNo!] });
      yield* received(client, po, 700, true);
      // The first load is whole; the second is short by 300 and was issued already.
      expect(yield* client.getInvoice({ invoiceNo: first.invoiceNo! })).toMatchObject({
        goodsTotal: 800,
        deliveryProblem: null,
      });
      expect(yield* client.getInvoice({ invoiceNo: second.invoiceNo! })).toMatchObject({
        goodsTotal: 1200,
        deliveryProblem: {
          outcome: "short",
          shortLines: [{ despatchLineId: second.lines[0]!.id, delivered: 300 }],
        },
      });
      const { undelivered } = yield* client.getSalesOrder({ orderNo: line.orderNo });
      expect(undelivered).toEqual([
        expect.objectContaining({ despatchNo: second.despatchNo, shipped: 600, missing: 300 }),
      ]);
    }),
  );

  it.effect("ships direct no more than a closed PO delivered", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const line = yield* order();
      const po = yield* supplierPo(client, line);
      yield* received(client, po, 800, true);
      const [ready] = yield* client.listDespatchableLines({
        customerCode: line.customerCode as never,
      });
      expect(ready!.dropShipSupply).toMatchObject({
        poNo: po.poNo,
        notSent: false,
        delivered: 800,
      });
      const refused = yield* shipDirect(client, line, 1000).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "ValidationFailed" });
      const bol = yield* shipDirect(client, line, 800, { completeLine: true });
      expect(yield* client.getInvoice({ invoiceNo: bol.invoiceNo! })).toMatchObject({
        goodsTotal: 1600,
        deliveryProblem: null,
        notDelivered: null,
      });
    }),
  );

  it.effect(
    "won't ship direct from a supplier who was not sent the PO, unless told they have",
    () =>
      Effect.gen(function* () {
        const client = yield* makeClient;
        const line = yield* order();
        const po = yield* supplierPo(client, line, false);
        const [ready] = yield* client.listDespatchableLines({
          customerCode: line.customerCode as never,
        });
        expect(ready!.dropShipSupply).toMatchObject({ notSent: true, delivered: null });
        const refused = yield* shipDirect(client, line, 1000).pipe(Effect.flip);
        expect(refused).toMatchObject({
          _tag: "ValidationFailed",
          message: expect.stringContaining(`PO ${po.poNo} has not been sent to`),
        });
        const bol = yield* shipDirect(client, line, 1000, { supplierHasOrder: true });
        expect(bol.supplierDelivers).toBe(true);
        expect(
          (yield* client.getInvoice({ invoiceNo: bol.invoiceNo! })).notDelivered,
        ).toMatchObject({
          kind: "supplier_not_sent",
          poNo: po.poNo,
        });
        // No truck of ours waits for it.
        const board = yield* client.getTripBoard({ date: bol.despatchDate });
        expect(board.waiting.map((s) => s.despatchNo)).not.toContain(bol.despatchNo);
        // The customer rings to say it came: recorded without a trip, though we'd use our truck.
        yield* client.recordDeliveryWithoutTrip({
          despatchNo: bol.despatchNo,
          outcome: "delivered",
          receiverName: "ZZ Receiver",
          note: "",
          capturedAt: new Date(),
          idempotencyKey: `zz-direct-${bol.despatchNo}`,
        });
        expect((yield* client.getInvoice({ invoiceNo: bol.invoiceNo! })).notDelivered).toBeNull();
      }),
  );
});

/** A BOL of the whole line out of stock. */
const shipStock = (
  client: Client,
  line: Order,
  more: Partial<Parameters<Client["createDespatch"]>[0]> = {},
) =>
  Effect.gen(function* () {
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId: line.partId,
      quantity: 1000,
      unitCost: 1,
      reference: "ZZ stock",
    });
    return yield* client.createDespatch({
      customerCode: line.customerCode as never,
      ...more,
      lines: [{ salesOrderLineId: line.lineId, quantity: 1000 }],
    });
  });

const recordedAs = (
  client: Client,
  despatchNo: number,
  outcome: "delivered" | "refused" | "not_delivered",
  capturedAt = new Date(),
) =>
  client.recordDeliveryWithoutTrip({
    despatchNo,
    outcome,
    receiverName: outcome === "delivered" ? "ZZ Receiver" : "",
    note: outcome === "delivered" ? "" : "ZZ wrong dock",
    capturedAt,
    idempotencyKey: `zz-${outcome}-${despatchNo}`,
  });

layer(testLayer(RpcHandlers), { timeout: 60_000 })("what a load's papers say", (it) => {
  it.effect("says on a pending invoice where goods not delivered are", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const kindOf = (invoiceNo: number | null) =>
        client
          .getInvoice({ invoiceNo: invoiceNo! })
          .pipe(Effect.map((invoice) => invoice.notDelivered?.kind ?? null));

      const pickup = yield* shipStock(client, yield* order(), { deliveryMethod: "pickup" });
      expect(yield* kindOf(pickup.invoiceNo)).toBe("pickup");
      yield* recordedAs(client, pickup.despatchNo, "delivered");
      expect(yield* kindOf(pickup.invoiceNo)).toBeNull();

      const carrier = yield* shipStock(client, yield* order(), { deliveryMethod: "carrier" });
      expect(yield* kindOf(carrier.invoiceNo)).toBe("carrier");
      yield* client.setProofOnFile({ despatchNos: [carrier.despatchNo], onFile: true });
      expect(yield* kindOf(carrier.invoiceNo)).toBeNull();

      const truck = yield* shipStock(client, yield* order(), { deliveryMethod: "own_truck" });
      expect(yield* kindOf(truck.invoiceNo)).toBe("no_trip");
      const { code: truckCode } = yield* client.saveTruck({
        code: zz("T"),
        name: "ZZ Truck",
        floorSpots: 10,
        maxWeightLb: 10_000,
      });
      const { code: driverCode } = yield* client.saveDriver({ code: zz("D"), name: "ZZ Driver" });
      const { tripNo } = yield* client.createTrip({ tripDate: day(), truckCode, driverCode });
      yield* client.setTripStops({ tripNo, stops: [{ despatchNo: truck.despatchNo }] });
      expect(
        (yield* client.getInvoice({ invoiceNo: truck.invoiceNo! })).notDelivered,
      ).toMatchObject({ kind: "trip_planned", tripNo });
      yield* client.setTripStatus({ tripNo, status: "dispatched" });
      expect(yield* kindOf(truck.invoiceNo)).toBe("trip_out");
      yield* client.setTripStatus({ tripNo, status: "done" });
      expect(yield* kindOf(truck.invoiceNo)).toBe("trip_unrecorded");
      // Issued, it is too late to say.
      yield* client.issueInvoices({ invoiceNos: [truck.invoiceNo!] });
      expect(yield* kindOf(truck.invoiceNo)).toBeNull();
    }),
  );

  it.effect("wants a reason to bill freight somebody else pays", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const line = yield* order();
      const freight = { description: "ZZ Freight", amount: 95 };
      const refused = yield* shipStock(client, line, {
        deliveryMethod: "carrier",
        freightTerms: "collect",
        freight,
      }).pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("the customer pays the carrier"),
      });
      const bol = yield* shipStock(client, line, {
        deliveryMethod: "carrier",
        freightTerms: "collect",
      });
      const set = (freightReason?: string) =>
        client.setDespatchFreight({
          despatchNo: bol.despatchNo,
          freight,
          ...(freightReason === undefined ? {} : { freightReason }),
        });
      expect((yield* set().pipe(Effect.flip))._tag).toBe("ValidationFailed");
      expect((yield* set("  ").pipe(Effect.flip))._tag).toBe("ValidationFailed");
      expect(yield* set("ZZ they asked us to arrange it")).toMatchObject({
        freight: { amount: 95 },
        freightReason: "ZZ they asked us to arrange it",
      });
      // Taken off, its reason goes too.
      const off = yield* client.setDespatchFreight({ despatchNo: bol.despatchNo, freight: null });
      expect(off).toMatchObject({ freight: null, freightReason: "" });

      // Billed as Prepaid, then the terms change: the same question.
      const prepaid = yield* shipStock(client, yield* order(), {
        deliveryMethod: "carrier",
        freightTerms: "prepaid",
        freight,
      });
      const change = { despatchNo: prepaid.despatchNo, freightTerms: "third_party" as const };
      expect((yield* client.setDespatchDelivery(change).pipe(Effect.flip))._tag).toBe(
        "ValidationFailed",
      );
      expect(
        yield* client.setDespatchDelivery({ ...change, freightReason: "ZZ agreed" }),
      ).toMatchObject({ freightTerms: "third_party", freightReason: "ZZ agreed" });

      // Whoever issues the invoice is told, and why it is billed.
      const invoice = client.getInvoice({ invoiceNo: prepaid.invoiceNo! });
      const said = { despatchNo: prepaid.despatchNo, freightTerms: "third_party" };
      expect((yield* invoice).freightOthersPay).toEqual({ ...said, reason: "ZZ agreed" });
      // Billed before anyone was asked why: told all the same, until the freight comes off.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        UPDATE despatch_notes SET freight_reason = '' WHERE despatch_no = ${prepaid.despatchNo}
      `;
      expect((yield* invoice).freightOthersPay).toEqual({ ...said, reason: "" });
      yield* client.setDespatchFreight({ despatchNo: prepaid.despatchNo, freight: null });
      expect((yield* invoice).freightOthersPay).toBeNull();
    }),
  );

  it.effect("keeps the address a load went to when it changes afterwards", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const sql = yield* SqlClient.SqlClient;
      const line = yield* order(day(), 2000);
      const gone = yield* shipStock(client, line, { deliveryMethod: "carrier" });
      const here = yield* shipStock(client, line, { deliveryMethod: "carrier" });
      yield* recordedAs(client, gone.despatchNo, "delivered");
      yield* sql`
        UPDATE delivery_addresses SET address_lines = ${["2 ZZ New Road"]}, city = 'ZZ City'
        WHERE id = ${line.addressId}
      `;
      expect(yield* client.getDespatch({ despatchNo: gone.despatchNo })).toMatchObject({
        deliveryAddress: { name: "ZZ Dock", addressLines: ["1 ZZ Road"], city: "ZZ Town" },
        addressChangedSince: true,
      });
      // The one still to go goes to the new address.
      expect(yield* client.getDespatch({ despatchNo: here.despatchNo })).toMatchObject({
        deliveryAddress: { addressLines: ["2 ZZ New Road"], city: "ZZ City" },
        addressChangedSince: false,
      });
      // Its invoice names where the goods went too, before it is issued and after.
      const invoice = client.getInvoice({ invoiceNo: gone.invoiceNo! });
      const went = { deliveryAddress: { lines: ["1 ZZ Road"], city: "ZZ Town" } };
      expect(yield* invoice).toMatchObject(went);
      yield* client.issueInvoices({ invoiceNos: [gone.invoiceNo!] });
      expect(yield* invoice).toMatchObject(went);
      // Changed again, it keeps the first.
      yield* sql`UPDATE delivery_addresses SET city = 'ZZ Third' WHERE id = ${line.addressId}`;
      expect((yield* client.getDespatch({ despatchNo: gone.despatchNo })).deliveryAddress).toEqual(
        expect.objectContaining({ city: "ZZ Town" }),
      );
    }),
  );

  // Rolled back: a load nobody took tells staff, whom other tests count the notifications of.
  it.effect("keeps the address a drop-ship went to once the supplier delivered it", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const sql = yield* SqlClient.SqlClient;
      const line = yield* order(day(), 2000);
      const po = yield* supplierPo(client, line);
      // Both ship today; the supplier's receipt covers the first.
      const arrived = yield* shipDirect(client, line, 1000);
      const waiting = yield* shipDirect(client, line, 1000);
      yield* received(client, po, 1000);
      yield* sql`UPDATE delivery_addresses SET city = 'ZZ City' WHERE id = ${line.addressId}`;
      expect(yield* client.getDespatch({ despatchNo: arrived.despatchNo })).toMatchObject({
        deliveryAddress: { city: "ZZ Town" },
        addressChangedSince: true,
      });
      expect(yield* client.getDespatch({ despatchNo: waiting.despatchNo })).toMatchObject({
        deliveryAddress: { city: "ZZ City" },
        addressChangedSince: false,
      });
    }),
  );

  it.effect("judges on time by the day the goods were accepted", () =>
    Effect.gen(function* () {
      yield* takeNumbers;
      const client = yield* makeClient;
      const timingOf = (despatchNo: number) =>
        client
          .listDespatchHistory({ despatchNo })
          .pipe(Effect.map(([row]) => [row!.timing, row!.daysLate]));
      /** What its row says of why, in words. */
      const whyOf = (despatchNo: number) =>
        client
          .listDespatchHistory({ despatchNo })
          .pipe(Effect.map(([row]) => (row!.why ? notOnTimeText(row!.why) : null)));
      const ship = (
        dueOn: IsoDate,
        despatchDate: IsoDate,
        deliveryMethod: "carrier" | "pickup" | "own_truck" = "carrier",
      ) =>
        Effect.gen(function* () {
          const line = yield* order(dueOn);
          return yield* shipStock(client, line, { deliveryMethod, despatchDate });
        });

      // A carrier took it, and never tells us when it arrives: by the day it left.
      const carried = yield* ship(day(-2), day(-2));
      expect(yield* timingOf(carried.despatchNo)).toEqual(["on_time", 0]);
      expect(yield* whyOf(carried.despatchNo)).toBeNull();
      expect(yield* whyOf((yield* ship(day(-2), day(-1))).despatchNo)).toBe(
        "Shipped after it was due",
      );
      expect(yield* timingOf((yield* ship(day(3), day())).despatchNo)).toEqual(["early", -3]);
      // A pickup or our own truck, and nobody said they have it: late once its day has passed.
      const driven = yield* ship(day(-2), day(-2), "own_truck");
      expect(yield* timingOf(driven.despatchNo)).toEqual(["late", 2]);
      expect(yield* whyOf(driven.despatchNo)).toBe("On no trip yet");
      const quiet = yield* ship(day(-2), day(-2), "pickup");
      expect(yield* timingOf(quiet.despatchNo)).toEqual(["late", 2]);
      expect(yield* whyOf(quiet.despatchNo)).toBe("Not collected yet");
      // Its signed copy is on file: it arrived, and the day it left is the best we know.
      yield* client.setProofOnFile({ despatchNos: [quiet.despatchNo], onFile: true });
      expect(yield* timingOf(quiet.despatchNo)).toEqual(["on_time", 0]);
      // Recorded all the same, a carrier's delivery takes over: today, two days late.
      const late = yield* ship(day(-2), day(-2));
      yield* recordedAs(client, late.despatchNo, "delivered");
      expect(yield* timingOf(late.despatchNo)).toEqual(["late", 2]);
      expect(yield* whyOf(late.despatchNo)).toBe(`Arrived ${dateText(day())}`);
      const refused = yield* ship(day(-2), day(-2));
      yield* recordedAs(client, refused.despatchNo, "refused");
      expect(yield* timingOf(refused.despatchNo)).toEqual(["not_delivered", null]);
      expect(yield* whyOf(refused.despatchNo)).toMatch(/^Refused: ZZ/);
      // Brought back: not delivered while its day is to come, late once it has passed.
      const back = yield* ship(day(), day());
      yield* recordedAs(client, back.despatchNo, "not_delivered");
      expect(yield* timingOf(back.despatchNo)).toEqual(["not_delivered", null]);
      expect(yield* whyOf(back.despatchNo)).toMatch(/^Came back: ZZ[^.]*$/);
      const overdue = yield* ship(day(-3), day(-3));
      yield* recordedAs(client, overdue.despatchNo, "not_delivered");
      expect(yield* timingOf(overdue.despatchNo)).toEqual(["late", 3]);

      const { customerCode } = overdue;
      const counts = (code: string) => client.despatchTimingCounts({ customerCode: code as never });
      expect(yield* counts(customerCode)).toEqual({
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
        const here = yield* shipStock(client, line, { deliveryMethod, despatchDate: leaves });
        expect(yield* timingOf(here.despatchNo)).toEqual(["not_delivered", null]);
        // Not due yet, so it is left out of the share.
        expect(yield* counts(line.customerCode)).toMatchObject({
          early: 0,
          notDelivered: 1,
          share: { onTime: 0, counted: 0, carriedOver: 0, started: true },
        });
        if (deliveryMethod === "own_truck") continue;
        // Collected, or delivered, today: early by the day it was, not by its ship date.
        yield* recordedAs(client, here.despatchNo, "delivered");
        expect(yield* timingOf(here.despatchNo)).toEqual(["early", -8]);
      }
      // A cancelled BOL never goes, so it is never late.
      const dropped = yield* ship(day(-2), day(-2));
      yield* client.cancelDespatch({ despatchNo: dropped.despatchNo, reason: "ZZ wrong note" });
      const [cancelled] = yield* client.listDespatchHistory({
        despatchNo: dropped.despatchNo,
        includeCancelled: true,
      });
      expect(cancelled!.timing).toBe("not_delivered");

      // Brought from the old system, which recorded no deliveries: by the day it left.
      const sql = yield* SqlClient.SqlClient;
      const old = yield* ship(day(-2), day(-3), "own_truck");
      yield* sql`
        INSERT INTO auth_user (id, name, email, email_verified)
        VALUES (${ORDER_IMPORT_USER_ID}, 'ZZ Import', 'zz-import@rlpackaging.ca', true)
        ON CONFLICT (id) DO NOTHING
      `;
      yield* sql`
        UPDATE despatch_notes SET created_by = ${ORDER_IMPORT_USER_ID}
        WHERE despatch_no = ${old.despatchNo}
      `;
      expect(yield* timingOf(old.despatchNo)).toEqual(["early", -1]);

      // Shipped direct: the day the customer had it, whatever day the BOL was made.
      const line = yield* order(day(-1));
      const po = yield* supplierPo(client, line);
      const direct = yield* shipDirect(client, line, 1000);
      expect(yield* timingOf(direct.despatchNo)).toEqual(["late", 1]);
      expect(yield* whyOf(direct.despatchNo)).toBe(`Nothing received on PO ${po.poNo}`);
      yield* client.receiveGoods({
        poNo: po.poNo,
        directToCustomer: true,
        receivedOn: day(-1),
        lines: [{ poLineId: po.poLineId, quantity: 1000 }],
      });
      expect(yield* timingOf(direct.despatchNo)).toEqual(["on_time", 0]);

      // Due later, it is not early until the supplier's delivery is booked, all that is to come.
      const ahead = yield* order(day(4));
      const aheadPo = yield* supplierPo(client, ahead);
      const early = yield* shipDirect(client, ahead, 1000);
      expect(yield* timingOf(early.despatchNo)).toEqual(["not_delivered", null]);
      yield* received(client, aheadPo, 500);
      expect(yield* timingOf(early.despatchNo)).toEqual(["not_delivered", null]);
      expect(yield* whyOf(early.despatchNo)).toBe(`Only part received on PO ${aheadPo.poNo}`);
      expect((yield* client.getDespatch({ despatchNo: early.despatchNo })).lines[0]).toMatchObject({
        openSupplierPoNo: aheadPo.poNo,
        supplierArrived: 500,
      });
      yield* received(client, aheadPo, 300, true);
      expect(yield* timingOf(early.despatchNo)).toEqual(["early", -4]);
    }).pipe(rolledBack),
  );
});
