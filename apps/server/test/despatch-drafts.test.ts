import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { deliveryAddress, intoStock, newItem, salesOrder, shipLines } from "./records.ts";
import {
  asRoles,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  suite,
  update,
  zz,
} from "./support.ts";

type Draft = Parameters<typeof rpc.createDraftDespatch>[0];
type Confirmation = Parameters<typeof rpc.confirmDraftDespatch>[0];

/** An open order at 2.00 with a line of each quantity, and ways to draft and to ship its first line. */
const orderLine = (...quantities: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const item = yield* newItem({ taxPct: 5 });
    const lines = quantities.map((quantity) => ({ partId: item.partId, quantity, price: 2 }));
    const order = yield* salesOrder(item.customerCode, lines, { customerPo: "PO-ZZ9" });
    const { customerCode } = item;
    const draft = (
      quantity: number,
      {
        line = {},
        lineId = order.lineId,
        ...more
      }: Partial<Draft> & {
        line?: Partial<Draft["lines"][number]>;
        lineId?: number;
      } = {},
    ) =>
      rpc.createDraftDespatch({
        customerCode,
        lines: [{ salesOrderLineId: lineId, quantity, ...line }],
        ...more,
      });
    /** Confirms a draft with what was loaded of the first line. */
    const confirm = (
      draftNo: number,
      quantity: number,
      line: Partial<NonNullable<Confirmation["lines"]>[number]> = {},
    ) =>
      rpc.confirmDraftDespatch({
        draftNo,
        lines: [{ salesOrderLineId: order.lineId, quantity, ...line }],
      });
    return { ...item, ...order, draft, confirm };
  });

const palletQty = (palletId: number) =>
  StockLedger.use((ledger) => ledger.lockPallet(palletId)).pipe(Effect.map((p) => p.quantity));

/** A back-to-back PO for the order line, delivered to the customer's delivery address or to us. */
const backToBackPo = (
  line: { customerCode: string; orderNo: number; lineId: number; partId: number },
  deliverTo: "customer" | "company",
) =>
  Effect.gen(function* () {
    const addressId = yield* deliveryAddress(line.customerCode, 1);
    yield* update("sales_orders", { orderNo: line.orderNo }, { deliveryAddressId: addressId });
    const poNo = yield* (yield* Sequences).next("purchase");
    yield* insert("purchase_orders", {
      poNo,
      type: "back_to_back",
      category: "bought_in",
      supplierCode: yield* fixtures.supplier(),
      deliverTo,
      customerDeliveryAddressId: deliverTo === "customer" ? addressId : null,
      salesOrderNo: line.orderNo,
    });
    yield* insert("purchase_order_lines", {
      poNo,
      lineNo: 1,
      partId: line.partId,
      quantity: 100,
      salesOrderLineId: line.lineId,
    });
    return poNo;
  });

suite("draft despatch notes", (it) => {
  it("drafts without moving stock, then confirms with the despatch's checks", function* () {
    const line = yield* orderLine(100);
    const { customerCode, orderNo, lineId } = line;
    const palletId = yield* intoStock(line.partId, 60);

    const draft = yield* line.draft(50, {
      despatchDate: day("2026-12-18"),
      haulier: "ZZ Haulage",
      line: { palletCount: 2 },
    });
    const { draftNo } = draft;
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
    expect(yield* rpc.listDespatchableLines({ customerCode, onDraft: true })).toMatchObject([
      { salesOrderLineId: lineId, draftNo },
    ]);
    // One order's lines, for "ready to ship" on the order.
    expect(yield* rpc.listDespatchableLines({ customerCode })).toMatchObject([{ orderNo }]);
    expect(yield* rpc.listDespatchableLines({ orderNo })).toMatchObject([
      { salesOrderLineId: lineId },
    ]);
    expect(yield* rpc.listDespatchableLines({ orderNo: 2_000_000_000 })).toEqual([]);
    expect(yield* rpc.listDespatchableLines({ customerCode, onDraft: false })).toEqual([]);

    // A line is on one open draft at a time.
    yield* line.draft(10).pipe(refusedAs("ValidationFailed"));
    expect(yield* rpc.listDraftDespatches({ customerCode })).toMatchObject([{ draftNo }]);

    // Confirming checks the stock as createDespatch does: 70 picked, 60 on hand.
    yield* line.confirm(draftNo, 70).pipe(refusedAs("InsufficientStock"));
    expect((yield* rpc.getDraftDespatch({ draftNo })).status).toBe("open");

    const idempotencyKey = `zz-draft-${zz()}`;
    const despatch = yield* rpc.confirmDraftDespatch({
      draftNo,
      lines: [{ salesOrderLineId: lineId, quantity: 55 }],
      idempotencyKey,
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

    const { despatchNo } = despatch;
    expect(yield* rpc.getDraftDespatch({ draftNo })).toMatchObject({
      status: "confirmed",
      despatchNo,
    });
    // A retry returns the same despatch; a second confirmation is refused.
    const retry = yield* rpc.confirmDraftDespatch({ draftNo, idempotencyKey });
    expect(retry.despatchNo).toBe(despatchNo);
    yield* rpc.confirmDraftDespatch({ draftNo }).pipe(refusedAs("InvalidState"));
  });

  it("leaves a draft's pallets uncounted while one of its lines is blank", function* () {
    const { customerCode, partId, lines } = yield* orderLine(100, 100);
    yield* intoStock(partId, 100);
    yield* intoStock(partId, 50);
    yield* intoStock(partId, 50);
    const draft = yield* rpc.createDraftDespatch({
      customerCode,
      lines: [
        { salesOrderLineId: lines[0]!.lineId, quantity: 100, palletCount: 2 },
        { salesOrderLineId: lines[1]!.lineId, quantity: 100 },
      ],
    });
    expect(draft.palletCount).toBeNull();
    // Confirmed, the blank line counts the two stock pallets it is taken from.
    const despatch = yield* rpc.confirmDraftDespatch({ draftNo: draft.draftNo });
    expect(despatch.palletCount).toBe(4);
  });

  it("starts an order's next BOL with the carrier its last one went by", function* () {
    const line = yield* orderLine(100);
    yield* intoStock(line.partId, 100);
    const went = {
      freightBillTo: "ZZ Freight payables",
      freightClass: "125",
      freightTerms: "third_party",
    } as const;
    yield* shipLines(line.customerCode, [[line.lineId, 40]], {
      deliveryMethod: "carrier",
      haulier: "ZZ Freight",
      ...went,
    });
    const [open] = yield* rpc.listDespatchableLines({ orderNo: line.orderNo });
    expect(open?.lastCarrier).toEqual({ carrierName: "ZZ Freight", ...went });
    const { draftNo } = yield* line.draft(30);
    const second = yield* rpc.confirmDraftDespatch({ draftNo });
    expect(second).toMatchObject({ deliveryMethod: "carrier", haulier: "ZZ Freight", ...went });
    // Said to go another way, it does.
    const own = yield* shipLines(line.customerCode, [[line.lineId, 30]], {
      deliveryMethod: "own_truck",
    });
    expect(own).toMatchObject({ deliveryMethod: "own_truck", haulier: "" });
  });

  it("cancels a draft and refuses more than the line may take", function* () {
    const line = yield* orderLine(100);
    yield* line.draft(500).pipe(refusedAs("OverShipment"));

    const { draftNo } = yield* line.draft(40);
    const reason = "Customer rang to wait";
    expect(yield* rpc.cancelDraftDespatch({ draftNo, reason })).toMatchObject({
      status: "cancelled",
      cancelReason: reason,
    });
    yield* rpc.confirmDraftDespatch({ draftNo }).pipe(refusedAs("InvalidState"));
    // Off the draft, the line is back in the "note not printed" list (it lists without
    // stock only when asked).
    const notPrinted = yield* rpc.listDespatchableLines({
      customerCode: line.customerCode,
      onDraft: false,
      includeWithoutStock: true,
    });
    expect(notPrinted).toMatchObject([{ draftNo: null }]);

    // Staff who only view despatches can't draft.
    yield* line.draft(1).pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
  });

  it("saves the customer's PO keyed while shipping on a line that has none", function* () {
    const line = yield* orderLine(100);
    const { orderNo, lineId } = line;
    yield* intoStock(line.partId, 100);
    const ship = (customerPo: string, quantity: number) =>
      shipLines(line.customerCode, [[lineId, quantity, { customerPo }]]);

    // The order has a PO: another one is not taken from the shipping screen.
    yield* ship("PO-ZZ-OTHER", 10).pipe(
      refusedAs("ValidationFailed", "already has customer PO PO-ZZ9"),
    );

    // With none, the BOL and its invoice carry the PO keyed.
    yield* update("sales_orders", { orderNo }, { customerPo: "" });
    const despatch = yield* ship(" PO-ZZ-LATE ", 60);
    expect(despatch.lines[0]!.customerPo).toBe("PO-ZZ-LATE");
    const invoice = yield* rpc.getInvoice({ invoiceNo: despatch.invoiceNo! });
    expect(invoice.customerPo).toBe("PO-ZZ-LATE");
    expect(invoice.lines[0]!.customerPo).toBe("PO-ZZ-LATE");
    // The order's only line, so the order has it too.
    const order = sql`SELECT customer_po AS po FROM sales_orders WHERE order_no = ${orderNo}`;
    expect(yield* order).toEqual([{ po: "PO-ZZ-LATE" }]);

    // A draft saves it at once, and confirming the draft may close the line short.
    yield* update("sales_orders", { orderNo }, { customerPo: "" });
    yield* update("sales_order_lines", { id: lineId }, { customerPo: "" });
    const draft = yield* line.draft(30, {
      palletGroups: [{ pallets: 3, quantity: 10 }],
      line: { customerPo: "PO-ZZ-DRAFT" },
    });
    expect(draft.lines[0]).toMatchObject({ customerPo: "PO-ZZ-DRAFT", outstanding: 40 });
    const closed = yield* line.confirm(draft.draftNo, 30, { completeLine: true });
    expect(closed.lines[0]!.completeLine).toBe(true);
    // What was drafted is what was loaded, so its pallet breakdown stands.
    expect(closed.palletGroups).toEqual([{ pallets: 3, quantity: 10 }]);
    const lineStatus = sql`SELECT status FROM sales_order_lines WHERE id = ${lineId}`;
    expect(yield* lineStatus).toEqual([{ status: "complete" }]);

    // A draft keeps what was said of the rest, and that nobody has said.
    expect(draft.lines[0]).toMatchObject({ completeLine: false, restFollows: false });

    // Cancelling the BOL that closed the line opens it again.
    yield* rpc.cancelDespatch({ despatchNo: closed.despatchNo, reason: "ZZ not loaded" });
    expect(yield* lineStatus).toEqual([{ status: "open" }]);
    const follows = yield* line.draft(30, { line: { completeLine: false } });
    expect(follows.lines[0]).toMatchObject({ completeLine: false, restFollows: true });
    yield* rpc.cancelDraftDespatch({ draftNo: follows.draftNo, reason: "ZZ not needed" });

    // The pallets drafted were not counted on confirming: the breakdown no longer holds.
    const again = yield* line.draft(10, {
      palletGroups: [{ pallets: 1, quantity: 10 }],
      line: { palletCount: 1 },
    });
    expect((yield* line.confirm(again.draftNo, 10)).palletGroups).toEqual([]);
  });

  it("ships a back-to-back line direct from the supplier with no stock", function* () {
    const line = yield* orderLine(100);
    const poNo = yield* backToBackPo(line, "customer");

    // Listed although nothing is in stock, with the PO that delivers it.
    const [ready] = yield* rpc.listDespatchableLines({ customerCode: line.customerCode });
    expect(ready).toMatchObject({ salesOrderLineId: line.lineId, dropShipPoNo: poNo });

    const dropped = [line.lineId, 100, { dropShip: true }] as const;
    const despatch = yield* shipLines(line.customerCode, [dropped], { supplierHasOrder: true });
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
    yield* shipLines(other.customerCode, [[other.lineId, 10, { dropShip: true }]]).pipe(
      refusedAs("ValidationFailed"),
    );
  });

  it("despatches a trip's planned lines for one customer onto the trip", function* () {
    const driver = yield* rpc.saveDriver({ code: zz("D"), name: "ZZ Driver" });
    const truck = yield* rpc.saveTruck({
      code: zz("T"),
      name: "ZZ Truck",
      floorSpots: 10,
      maxWeightLb: 10000,
      usualDriverCode: driver.code,
    });
    const line = yield* orderLine(30);
    const { customerCode, lineId } = line;
    yield* intoStock(line.partId, 30);
    const tripDate = day(`20${40 + Math.floor(Math.random() * 50)}-03-14`);
    const { tripNo } = yield* rpc.createTrip({ tripDate, truckCode: truck.code });
    yield* rpc.planOrderLines({ tripNo, salesOrderLineIds: [lineId] });
    expect(yield* rpc.listDespatchableLines({ tripNo, customerCode })).toMatchObject([
      { salesOrderLineId: lineId, tripNo },
    ]);

    // Drafted for the trip, confirmed onto it.
    const draft = yield* line.draft(30, { despatchDate: tripDate, tripNo });
    expect(draft.tripNo).toBe(tripNo);
    const { despatchNo } = yield* rpc.confirmDraftDespatch({ draftNo: draft.draftNo });
    // Shipped in full, the line leaves the trip's planned lines.
    expect(yield* rpc.getTrip({ tripNo })).toMatchObject({ stops: [{ despatchNo }], lines: [] });

    // A trip that has left takes no more BOLs.
    yield* rpc.setTripStatus({ tripNo, status: "dispatched" });
    const late = yield* orderLine(5);
    yield* intoStock(late.partId, 5);
    yield* shipLines(late.customerCode, [[late.lineId, 5]], { tripNo }).pipe(
      refusedAs("InvalidState"),
    );
  });

  /** A pallet of `quantity` at a new location that is `sort` along the way round. */
  const palletAt = (partId: number, quantity: number, sort: number) =>
    Effect.gen(function* () {
      const at = yield* fixtures.referenceCode("location", zz("L"));
      yield* update("reference_codes", { kind: "location", code: at }, { sortOrder: sort });
      const id = yield* intoStock(partId, quantity);
      yield* update("pallets", { id }, { locationCode: at });
      return { id, at };
    });

  it("picks the oldest pallets, listed in the order they are walked to", function* () {
    const line = yield* orderLine(100);
    const oldest = yield* palletAt(line.partId, 60, 9002);
    const newer = yield* palletAt(line.partId, 60, 9001);
    const newest = yield* palletAt(line.partId, 60, 9000);

    const draft = yield* line.draft(100);
    expect(draft.lines[0]!.picks).toEqual([
      { palletId: newer.id, quantity: 40, locationCode: newer.at },
      { palletId: oldest.id, quantity: 60, locationCode: oldest.at },
    ]);
    // What the shipping screens offer: every pallet, the ones taken unsaid first.
    const [offered] = yield* rpc.listLinePallets({ salesOrderLineIds: [line.lineId] });
    expect(offered!.pallets).toMatchObject([
      { palletId: oldest.id, quantity: 60 },
      { palletId: newer.id, quantity: 60 },
      { palletId: newest.id, quantity: 60 },
    ]);
  });

  it("ships the pallets that were loaded, not the oldest", function* () {
    const line = yield* orderLine(100);
    const oldest = yield* palletAt(line.partId, 60, 1);
    const loaded = yield* palletAt(line.partId, 60, 2);
    const draft = yield* line.draft(60);
    expect(draft.lines[0]!.picks).toMatchObject([{ palletId: oldest.id }]);

    // The picker took the other pallet, and 10 short off it.
    const bol = yield* line.confirm(draft.draftNo, 50, {
      pallets: [{ palletId: loaded.id, quantity: 50 }],
    });
    expect(bol.lines[0]!.quantity).toBe(50);
    expect([yield* palletQty(oldest.id), yield* palletQty(loaded.id)]).toEqual([60, 10]);

    // Pallets that don't add up to what ships are refused, and nothing moves.
    const pallets = [{ palletId: oldest.id, quantity: 15 }];
    yield* shipLines(line.customerCode, [[line.lineId, 20, { pallets }]]).pipe(
      refusedAs("ValidationFailed"),
    );
    expect(yield* palletQty(oldest.id)).toBe(60);
  });

  it("keeps the pallets a pick list was printed with, and sends the next one elsewhere", function* () {
    const line = yield* orderLine(100, 50);
    const secondId = line.lines[1]!.lineId;
    const first = yield* palletAt(line.partId, 50, 1);
    const other = yield* palletAt(line.partId, 50, 2);
    const picksOf = (draftNo: number) =>
      rpc
        .getDraftDespatch({ draftNo })
        .pipe(Effect.map((d) => d.lines[0]!.picks.map((p) => p.palletId)));

    const printed = yield* line.draft(50);
    yield* rpc.markDraftDespatchPrinted({ draftNo: printed.draftNo });
    // Another truck's pick list doesn't send a second person to the same pallet.
    const next = yield* line.draft(50, { lineId: secondId });
    expect(yield* picksOf(next.draftNo)).toEqual([other.id]);
    const [offered] = yield* rpc.listLinePallets({ salesOrderLineIds: [secondId] });
    expect(offered!.pallets).toMatchObject([
      { palletId: other.id, onDraftNo: null },
      { palletId: first.id, onDraftNo: printed.draftNo },
    ]);

    // Confirming the printed draft, its own pallets are on no other list, and come first.
    const [own] = yield* rpc.listLinePallets({
      salesOrderLineIds: [line.lineId],
      draftNo: printed.draftNo,
    });
    expect(own!.pallets).toMatchObject([
      { palletId: first.id, onDraftNo: null },
      { palletId: other.id, onDraftNo: null },
    ]);

    // An older pallet turning up changes nothing on the list in the picker's hand.
    const older = yield* palletAt(line.partId, 50, 0);
    yield* sql`
      UPDATE pallets SET created_at = now() - interval '9 days' WHERE id = ${older.id}
    `;
    expect(yield* picksOf(printed.draftNo)).toEqual([first.id]);
    yield* line.confirm(printed.draftNo, 30);
    expect([yield* palletQty(first.id), yield* palletQty(older.id)]).toEqual([20, 50]);
  });
});
