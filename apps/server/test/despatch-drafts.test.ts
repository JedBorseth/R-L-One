import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  InvoiceRpcs,
  type IsoDate,
  TransportSetupRpcs,
  TripRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { TransportSetupHandlers } from "../src/transport/setupHandlers.ts";
import { TripHandlers } from "../src/transport/tripHandlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

const Rows = <S extends Schema.Top>(schema: S) => Schema.decodeUnknownEffect(Schema.Array(schema));
const decodeIds = Rows(Schema.Struct({ id: Schema.Int }));
const date = (value: string) => value as IsoDate;

/** A customer with a finished part and an open order line of `quantity`. */
const orderLine = (quantity: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, 'PO-ZZ9')
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', ${quantity}, 2, 'EAC', 1,
              '2026-12-20'::date)
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    return { customerCode, partId, orderNo, lineId: line!.id };
  }).pipe(Effect.orDie);

const stock = (partId: number, quantity: number) =>
  Effect.gen(function* () {
    return yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity,
      unitCost: 0.5,
      reference: "test stock",
      worksOrderNo: null,
    });
  });

const palletQty = (palletId: number) =>
  Effect.gen(function* () {
    return (yield* (yield* StockLedger).lockPallet(palletId)).quantity;
  }).pipe(Effect.orDie);

/** A back-to-back PO for the order line, delivered to the customer's delivery address or to us. */
const backToBackPo = (
  line: { customerCode: string; orderNo: number; lineId: number; partId: number },
  deliverTo: "customer" | "company",
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const supplierCode = yield* fixtures.supplier(zz("S"));
    const [address] = yield* sql`
      INSERT INTO delivery_addresses (customer_code, number, name, address_lines, city, region)
      VALUES (${line.customerCode}, 1, 'ZZ Site', ${["1 ZZ Road"]}, 'Testville', 'BC')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    yield* sql`UPDATE sales_orders SET delivery_address_id = ${address!.id} WHERE order_no = ${line.orderNo}`;
    const poNo = yield* (yield* Sequences).next("purchase");
    yield* sql`
      INSERT INTO purchase_orders (po_no, type, category, supplier_code, deliver_to,
                                   customer_delivery_address_id, sales_order_no)
      VALUES (${poNo}, 'back_to_back', 'bought_in', ${supplierCode}, ${deliverTo},
              ${deliverTo === "customer" ? address!.id : null}, ${line.orderNo})
    `;
    yield* sql`
      INSERT INTO purchase_order_lines (po_no, line_no, part_id, quantity, sales_order_line_id)
      VALUES (${poNo}, 1, ${line.partId}, 100, ${line.lineId})
    `;
    return poNo;
  }).pipe(Effect.orDie);

const handlers = Layer.mergeAll(
  DespatchHandlers,
  InvoiceHandlers,
  TripHandlers,
  TransportSetupHandlers,
);

layer(testLayer(handlers))("draft despatch notes", (it) => {
  it.effect("drafts without moving stock, then confirms with the despatch's checks", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(DespatchRpcs);
      const line = yield* orderLine(100);
      const palletId = yield* stock(line.partId, 60);

      const draft = yield* client.createDraftDespatch({
        customerCode: line.customerCode as never,
        despatchDate: date("2026-12-18"),
        haulier: "ZZ Haulage",
        lines: [{ salesOrderLineId: line.lineId, quantity: 50, palletCount: 2 }],
      });
      expect(draft).toMatchObject({
        status: "open",
        despatchDate: "2026-12-18",
        haulier: "ZZ Haulage",
        totalQuantity: 50,
        lineCount: 1,
        palletCount: 2,
        despatchNo: null,
      });
      expect(draft.lines[0]).toMatchObject({
        quantity: 50,
        outstanding: 100,
        inStock: 60,
        // What the picker is to fetch: the pallet confirming it would take.
        picks: [{ palletId, quantity: 50, locationCode: "WHSE" }],
      });
      // Nothing moved: the stock is still on its pallet and the line still owes it all.
      expect(yield* palletQty(palletId)).toBe(60);

      // The delivery requirements tell drafted rows from the rest.
      const onDraft = yield* client.listDespatchableLines({
        customerCode: line.customerCode as never,
        onDraft: true,
      });
      expect(onDraft.map((l) => [l.salesOrderLineId, l.draftNo])).toEqual([
        [line.lineId, draft.draftNo],
      ]);
      // One order's lines, for "ready to ship" on the order.
      const [ofCustomer] = yield* client.listDespatchableLines({
        customerCode: line.customerCode as never,
      });
      const ofOrder = yield* client.listDespatchableLines({ orderNo: ofCustomer!.orderNo });
      expect(ofOrder.map((l) => l.salesOrderLineId)).toEqual([line.lineId]);
      expect(yield* client.listDespatchableLines({ orderNo: 2_000_000_000 as never })).toEqual([]);
      const notPrinted = yield* client.listDespatchableLines({
        customerCode: line.customerCode as never,
        onDraft: false,
      });
      expect(notPrinted).toEqual([]);

      // A line is on one open draft at a time.
      const twice = yield* client
        .createDraftDespatch({
          customerCode: line.customerCode as never,
          lines: [{ salesOrderLineId: line.lineId, quantity: 10 }],
        })
        .pipe(Effect.flip);
      expect(twice._tag).toBe("ValidationFailed");

      const listed = yield* client.listDraftDespatches({
        customerCode: line.customerCode as never,
      });
      expect(listed.map((d) => d.draftNo)).toEqual([draft.draftNo]);

      // Confirming checks the stock as createDespatch does: 70 picked, 60 on hand.
      const short = yield* client
        .confirmDraftDespatch({
          draftNo: draft.draftNo,
          lines: [{ salesOrderLineId: line.lineId, quantity: 70 }],
        })
        .pipe(Effect.flip);
      expect(short._tag).toBe("InsufficientStock");
      expect((yield* client.getDraftDespatch({ draftNo: draft.draftNo })).status).toBe("open");

      const key = `zz-draft-${zz()}`;
      const despatch = yield* client.confirmDraftDespatch({
        draftNo: draft.draftNo,
        lines: [{ salesOrderLineId: line.lineId, quantity: 55 }],
        idempotencyKey: key,
      });
      expect(despatch).toMatchObject({
        despatchDate: "2026-12-18",
        haulier: "ZZ Haulage",
        totalQuantity: 55,
        status: "confirmed",
      });
      expect(despatch.invoiceNo).not.toBeNull();
      // The 2 pallets drafted were of 50: loaded otherwise, the BOL goes by the one it lists.
      expect(despatch.lines[0]).toMatchObject({ quantity: 55, palletCount: null, dropShip: false });
      expect(despatch.lines[0]!.pallets).toHaveLength(1);
      expect(yield* palletQty(palletId)).toBe(5);

      const confirmed = yield* client.getDraftDespatch({ draftNo: draft.draftNo });
      expect(confirmed).toMatchObject({ status: "confirmed", despatchNo: despatch.despatchNo });
      // A retry returns the same despatch; a second confirmation is refused.
      const retry = yield* client.confirmDraftDespatch({
        draftNo: draft.draftNo,
        idempotencyKey: key,
      });
      expect(retry.despatchNo).toBe(despatch.despatchNo);
      const again = yield* client
        .confirmDraftDespatch({ draftNo: draft.draftNo })
        .pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");
    }),
  );

  it.effect("leaves a draft's pallets uncounted while one of its lines is blank", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(DespatchRpcs);
      const line = yield* orderLine(100);
      const [other] = yield* sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       price_unit_code, cost_price, due_on)
        VALUES (${line.orderNo}, 2, ${line.partId}, 'sales_and_works', 100, 2, 'EAC', 1,
                '2026-12-20'::date)
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      yield* stock(line.partId, 100);
      yield* stock(line.partId, 50);
      yield* stock(line.partId, 50);
      const draft = yield* client.createDraftDespatch({
        customerCode: line.customerCode as never,
        lines: [
          { salesOrderLineId: line.lineId, quantity: 100, palletCount: 2 },
          { salesOrderLineId: other!.id, quantity: 100 },
        ],
      });
      expect(draft.palletCount).toBeNull();
      // Confirmed, the blank line counts the two stock pallets it is taken from.
      const despatch = yield* client.confirmDraftDespatch({ draftNo: draft.draftNo });
      expect(despatch.palletCount).toBe(4);
    }),
  );

  it.effect("starts an order's next BOL with the carrier its last one went by", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(DespatchRpcs);
      const line = yield* orderLine(100);
      yield* stock(line.partId, 100);
      yield* client.createDespatch({
        customerCode: line.customerCode as never,
        deliveryMethod: "carrier",
        haulier: "ZZ Freight",
        freightBillTo: "ZZ Freight payables",
        freightClass: "125",
        freightTerms: "third_party",
        lines: [{ salesOrderLineId: line.lineId, quantity: 40 }],
      });
      const went = {
        freightBillTo: "ZZ Freight payables",
        freightClass: "125",
        freightTerms: "third_party",
      };
      const [open] = yield* client.listDespatchableLines({ orderNo: line.orderNo });
      expect(open?.lastCarrier).toEqual({ carrierName: "ZZ Freight", ...went });
      const rest = [{ salesOrderLineId: line.lineId, quantity: 30 }];
      const draft = yield* client.createDraftDespatch({
        customerCode: line.customerCode as never,
        lines: rest,
      });
      const second = yield* client.confirmDraftDespatch({ draftNo: draft.draftNo });
      expect(second).toMatchObject({ deliveryMethod: "carrier", haulier: "ZZ Freight", ...went });
      // Said to go another way, it does.
      const own = yield* client.createDespatch({
        customerCode: line.customerCode as never,
        deliveryMethod: "own_truck",
        lines: rest,
      });
      expect(own).toMatchObject({ deliveryMethod: "own_truck", haulier: "" });
    }),
  );

  it.effect("cancels a draft and refuses more than the line may take", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(DespatchRpcs);
      const line = yield* orderLine(100);
      const over = yield* client
        .createDraftDespatch({
          customerCode: line.customerCode as never,
          lines: [{ salesOrderLineId: line.lineId, quantity: 500 }],
        })
        .pipe(Effect.flip);
      expect(over._tag).toBe("OverShipment");

      const draft = yield* client.createDraftDespatch({
        customerCode: line.customerCode as never,
        lines: [{ salesOrderLineId: line.lineId, quantity: 40 }],
      });
      const cancelled = yield* client.cancelDraftDespatch({
        draftNo: draft.draftNo,
        reason: "Customer rang to wait",
      });
      expect(cancelled).toMatchObject({
        status: "cancelled",
        cancelReason: "Customer rang to wait",
      });
      const confirm = yield* client
        .confirmDraftDespatch({ draftNo: draft.draftNo })
        .pipe(Effect.flip);
      expect(confirm._tag).toBe("InvalidState");
      // Off the draft, the line is back in the "note not printed" list (it lists without
      // stock only when asked).
      const notPrinted = yield* client.listDespatchableLines({
        customerCode: line.customerCode as never,
        onDraft: false,
        includeWithoutStock: true,
      });
      expect(notPrinted.map((l) => l.draftNo)).toEqual([null]);

      // Staff who only view despatches can't draft.
      const forbidden = yield* client
        .createDraftDespatch({
          customerCode: line.customerCode as never,
          lines: [{ salesOrderLineId: line.lineId, quantity: 1 }],
        })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(forbidden._tag).toBe("Forbidden");
    }),
  );

  it.effect("saves the customer's PO keyed while shipping on a line that has none", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(DespatchRpcs);
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const line = yield* orderLine(100);
      yield* stock(line.partId, 100);
      const ship = (customerPo: string, quantity: number) =>
        client.createDespatch({
          customerCode: line.customerCode as never,
          lines: [{ salesOrderLineId: line.lineId, quantity, customerPo }],
        });

      // The order has a PO: another one is not taken from the shipping screen.
      const refused = yield* ship("PO-ZZ-OTHER", 10).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "ValidationFailed" });
      expect(String(refused)).toContain("already has customer PO PO-ZZ9");

      // With none, the BOL and its invoice carry the PO keyed.
      yield* sql`UPDATE sales_orders SET customer_po = '' WHERE order_no = ${line.orderNo}`;
      const despatch = yield* ship(" PO-ZZ-LATE ", 60);
      expect(despatch.lines[0]!.customerPo).toBe("PO-ZZ-LATE");
      const invoice = yield* invoices.getInvoice({ invoiceNo: despatch.invoiceNo! });
      expect(invoice.customerPo).toBe("PO-ZZ-LATE");
      expect(invoice.lines[0]!.customerPo).toBe("PO-ZZ-LATE");
      // The order's only line, so the order has it too.
      const [order] = yield* sql`
        SELECT customer_po AS po FROM sales_orders WHERE order_no = ${line.orderNo}
      `;
      expect(order).toEqual({ po: "PO-ZZ-LATE" });

      // A draft saves it at once, and confirming the draft may close the line short.
      yield* sql`UPDATE sales_orders SET customer_po = '' WHERE order_no = ${line.orderNo}`;
      yield* sql`UPDATE sales_order_lines SET customer_po = '' WHERE id = ${line.lineId}`;
      const draft = yield* client.createDraftDespatch({
        customerCode: line.customerCode as never,
        palletGroups: [{ pallets: 3, quantity: 10 }],
        lines: [{ salesOrderLineId: line.lineId, quantity: 30, customerPo: "PO-ZZ-DRAFT" }],
      });
      expect(draft.lines[0]).toMatchObject({ customerPo: "PO-ZZ-DRAFT", outstanding: 40 });
      const closed = yield* client.confirmDraftDespatch({
        draftNo: draft.draftNo,
        lines: [{ salesOrderLineId: line.lineId, quantity: 30, completeLine: true }],
      });
      expect(closed.lines[0]!.completeLine).toBe(true);
      // What was drafted is what was loaded, so its pallet breakdown stands.
      expect(closed.palletGroups).toEqual([{ pallets: 3, quantity: 10 }]);
      const lineStatus = sql`
        SELECT status FROM sales_order_lines WHERE id = ${line.lineId}
      `.pipe(Effect.map((rows) => rows[0]));
      expect(yield* lineStatus).toEqual({ status: "complete" });

      // A draft keeps what was said of the rest, and that nobody has said.
      expect(draft.lines[0]).toMatchObject({ completeLine: false, restFollows: false });

      // Cancelling the BOL that closed the line opens it again.
      yield* client.cancelDespatch({ despatchNo: closed.despatchNo, reason: "ZZ not loaded" });
      expect(yield* lineStatus).toEqual({ status: "open" });
      const follows = yield* client.createDraftDespatch({
        customerCode: line.customerCode as never,
        lines: [{ salesOrderLineId: line.lineId, quantity: 30, completeLine: false }],
      });
      expect(follows.lines[0]).toMatchObject({ completeLine: false, restFollows: true });
      yield* client.cancelDraftDespatch({ draftNo: follows.draftNo, reason: "ZZ not needed" });

      // The pallets drafted were not counted on confirming: the breakdown no longer holds.
      const again = yield* client.createDraftDespatch({
        customerCode: line.customerCode as never,
        palletGroups: [{ pallets: 1, quantity: 10 }],
        lines: [{ salesOrderLineId: line.lineId, quantity: 10, palletCount: 1 }],
      });
      const uncounted = yield* client.confirmDraftDespatch({
        draftNo: again.draftNo,
        lines: [{ salesOrderLineId: line.lineId, quantity: 10 }],
      });
      expect(uncounted.palletGroups).toEqual([]);
    }),
  );

  it.effect("ships a back-to-back line direct from the supplier with no stock", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(DespatchRpcs);
      const line = yield* orderLine(100);
      const poNo = yield* backToBackPo(line, "customer");

      // Listed although nothing is in stock, with the PO that delivers it.
      const [ready] = yield* client.listDespatchableLines({
        customerCode: line.customerCode as never,
      });
      expect(ready).toMatchObject({ salesOrderLineId: line.lineId, dropShipPoNo: poNo });

      const despatch = yield* client.createDespatch({
        customerCode: line.customerCode as never,
        supplierHasOrder: true,
        lines: [{ salesOrderLineId: line.lineId, quantity: 100, dropShip: true }],
      });
      expect(despatch.lines[0]).toMatchObject({
        quantity: 100,
        dropShip: true,
        pallets: [],
        completeLine: true,
      });
      expect(despatch.invoiceNo).not.toBeNull();

      // A PO delivered to the company cannot be drop-shipped.
      const other = yield* orderLine(10);
      yield* backToBackPo(other, "company");
      const refused = yield* client
        .createDespatch({
          customerCode: other.customerCode as never,
          lines: [{ salesOrderLineId: other.lineId, quantity: 10, dropShip: true }],
        })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("despatches a trip's planned lines for one customer onto the trip", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(DespatchRpcs);
      const trips = yield* RpcTest.makeClient(TripRpcs);
      const setup = yield* RpcTest.makeClient(TransportSetupRpcs);
      const driver = yield* setup.saveDriver({ code: zz("D"), name: "ZZ Driver" });
      const truck = yield* setup.saveTruck({
        code: zz("T"),
        name: "ZZ Truck",
        floorSpots: 10,
        maxWeightLb: 10000,
        usualDriverCode: driver.code,
      });
      const line = yield* orderLine(30);
      yield* stock(line.partId, 30);
      const tripDate = date(`20${40 + Math.floor(Math.random() * 50)}-03-14`);
      const trip = yield* trips.createTrip({ tripDate, truckCode: truck.code });
      yield* trips.planOrderLines({ tripNo: trip.tripNo, salesOrderLineIds: [line.lineId] });

      const onTrip = yield* client.listDespatchableLines({
        tripNo: trip.tripNo,
        customerCode: line.customerCode as never,
      });
      expect(onTrip.map((l) => [l.salesOrderLineId, l.tripNo])).toEqual([
        [line.lineId, trip.tripNo],
      ]);

      // Drafted for the trip, confirmed onto it.
      const draft = yield* client.createDraftDespatch({
        customerCode: line.customerCode as never,
        despatchDate: tripDate,
        tripNo: trip.tripNo,
        lines: onTrip.map((l) => ({ salesOrderLineId: l.salesOrderLineId, quantity: 30 })),
      });
      expect(draft.tripNo).toBe(trip.tripNo);
      const despatch = yield* client.confirmDraftDespatch({ draftNo: draft.draftNo });
      const after = yield* trips.getTrip({ tripNo: trip.tripNo });
      expect(after.stops.map((s) => s.despatchNo)).toEqual([despatch.despatchNo]);
      // Shipped in full, the line leaves the trip's planned lines.
      expect(after.lines).toEqual([]);

      // A trip that has left takes no more BOLs.
      yield* trips.setTripStatus({ tripNo: trip.tripNo, status: "dispatched" });
      const late = yield* orderLine(5);
      yield* stock(late.partId, 5);
      const refused = yield* client
        .createDespatch({
          customerCode: late.customerCode as never,
          tripNo: trip.tripNo,
          lines: [{ salesOrderLineId: late.lineId, quantity: 5 }],
        })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");
    }),
  );

  /** A pallet of `quantity` at a new location that is `sort` along the way round. */
  const palletAt = (partId: number, quantity: number, sort: number) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const at = yield* fixtures.referenceCode("location", zz("L"));
      yield* sql`
        UPDATE reference_codes SET sort_order = ${sort} WHERE kind = 'location' AND code = ${at}
      `.pipe(Effect.orDie);
      const id = yield* stock(partId, quantity);
      yield* sql`UPDATE pallets SET location_code = ${at} WHERE id = ${id}`.pipe(Effect.orDie);
      return { id, at };
    });

  it.effect("picks the oldest pallets, listed in the order they are walked to", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(DespatchRpcs);
      const line = yield* orderLine(100);
      const oldest = yield* palletAt(line.partId, 60, 9002);
      const newer = yield* palletAt(line.partId, 60, 9001);
      const newest = yield* palletAt(line.partId, 60, 9000);

      const draft = yield* client.createDraftDespatch({
        customerCode: line.customerCode as never,
        lines: [{ salesOrderLineId: line.lineId, quantity: 100 }],
      });
      expect(draft.lines[0]!.picks).toEqual([
        { palletId: newer.id, quantity: 40, locationCode: newer.at },
        { palletId: oldest.id, quantity: 60, locationCode: oldest.at },
      ]);
      // What the shipping screens offer: every pallet, the ones taken unsaid first.
      const [offered] = yield* client.listLinePallets({ salesOrderLineIds: [line.lineId] });
      expect(offered!.pallets.map((p) => [p.palletId, p.quantity])).toEqual([
        [oldest.id, 60],
        [newer.id, 60],
        [newest.id, 60],
      ]);
    }),
  );

  it.effect("ships the pallets that were loaded, not the oldest", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(DespatchRpcs);
      const line = yield* orderLine(100);
      const oldest = yield* palletAt(line.partId, 60, 1);
      const loaded = yield* palletAt(line.partId, 60, 2);
      const draft = yield* client.createDraftDespatch({
        customerCode: line.customerCode as never,
        lines: [{ salesOrderLineId: line.lineId, quantity: 60 }],
      });
      expect(draft.lines[0]!.picks.map((p) => p.palletId)).toEqual([oldest.id]);

      // The picker took the other pallet, and 10 short off it.
      const bol = yield* client.confirmDraftDespatch({
        draftNo: draft.draftNo,
        lines: [
          {
            salesOrderLineId: line.lineId,
            quantity: 50,
            pallets: [{ palletId: loaded.id, quantity: 50 }],
          },
        ],
      });
      expect(bol.lines[0]!.quantity).toBe(50);
      expect([yield* palletQty(oldest.id), yield* palletQty(loaded.id)]).toEqual([60, 10]);

      // Pallets that don't add up to what ships are refused, and nothing moves.
      const wrong = yield* client
        .createDespatch({
          customerCode: line.customerCode as never,
          lines: [
            {
              salesOrderLineId: line.lineId,
              quantity: 20,
              pallets: [{ palletId: oldest.id, quantity: 15 }],
            },
          ],
        })
        .pipe(Effect.flip);
      expect(wrong._tag).toBe("ValidationFailed");
      expect(yield* palletQty(oldest.id)).toBe(60);
    }),
  );

  it.effect(
    "keeps the pallets a pick list was printed with, and sends the next one elsewhere",
    () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(DespatchRpcs);
        const sql = yield* SqlClient.SqlClient;
        const line = yield* orderLine(100);
        const [second] = yield* sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       price_unit_code, cost_price, due_on)
        VALUES (${line.orderNo}, 2, ${line.partId}, 'sales_and_works', 50, 2, 'EAC', 1,
                '2026-12-20'::date)
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        const first = yield* palletAt(line.partId, 50, 1);
        const other = yield* palletAt(line.partId, 50, 2);
        const draftOf = (salesOrderLineId: number) =>
          client.createDraftDespatch({
            customerCode: line.customerCode as never,
            lines: [{ salesOrderLineId, quantity: 50 }],
          });
        const picksOf = (draftNo: number) =>
          client
            .getDraftDespatch({ draftNo })
            .pipe(Effect.map((d) => d.lines[0]!.picks.map((p) => p.palletId)));

        const printed = yield* draftOf(line.lineId);
        yield* client.markDraftDespatchPrinted({ draftNo: printed.draftNo });
        // Another truck's pick list doesn't send a second person to the same pallet.
        const next = yield* draftOf(second!.id);
        expect(yield* picksOf(next.draftNo)).toEqual([other.id]);
        const [offered] = yield* client.listLinePallets({ salesOrderLineIds: [second!.id] });
        expect(offered!.pallets.map((p) => [p.palletId, p.onDraftNo])).toEqual([
          [other.id, null],
          [first.id, printed.draftNo],
        ]);

        // Confirming the printed draft, its own pallets are on no other list, and come first.
        const [own] = yield* client.listLinePallets({
          salesOrderLineIds: [line.lineId],
          draftNo: printed.draftNo,
        });
        expect(own!.pallets.map((p) => [p.palletId, p.onDraftNo])).toEqual([
          [first.id, null],
          [other.id, null],
        ]);

        // An older pallet turning up changes nothing on the list in the picker's hand.
        const older = yield* palletAt(line.partId, 50, 0);
        yield* sql`
        UPDATE pallets SET created_at = now() - interval '9 days' WHERE id = ${older.id}
      `.pipe(Effect.orDie);
        expect(yield* picksOf(printed.draftNo)).toEqual([first.id]);
        yield* client.confirmDraftDespatch({
          draftNo: printed.draftNo,
          lines: [{ salesOrderLineId: line.lineId, quantity: 30 }],
        });
        expect([yield* palletQty(first.id), yield* palletQty(older.id)]).toEqual([20, 50]);
      }),
  );
});
