import { expect } from "@effect/vitest";
import { businessDate, type IsoDate, type Role, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcHandlers } from "../src/handlers.ts";
import { addDays } from "../src/production/Calendar.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { OrderStatusHandlers } from "../src/status-links/handlers.ts";
import { as, asRoles, fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

/**
 * What the order desk follows up on: goods a supplier ships to the customer, a supplier's new
 * date, orders later than promised, and putting a BOL right (docs/transport.md, docs/sales.md).
 */

const day = (s: string) => s as IsoDate;

const staff = (roles: ReadonlyArray<Role>, name: string) =>
  Effect.gen(function* () {
    const id = `zz-${zz("F").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    }
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

/** An open order line for 100 of a finished item with no job, due `dueOn`. */
const orderLine = (dueOn: string, options: { readonly palletPrice?: number } = {}) =>
  Effect.gen(function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    const [address] = yield* sql<{ id: number }>`
      INSERT INTO delivery_addresses (customer_code, number, name, address_lines, city, region)
      VALUES (${customerCode}, 1, 'ZZ Site', ${["1 ZZ Road"]}, 'Testville', 'BC')
      RETURNING id
    `;
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po, delivery_address_id)
      VALUES (${orderNo}, ${customerCode}, 'PO-ZZ7', ${address!.id})
    `;
    const [line] = yield* sql<{ id: number }>`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on, pallet_price)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', 100, 2, 'EAC', 1, ${dueOn}::date,
              ${options.palletPrice ?? null}::numeric)
      RETURNING id
    `;
    return { customerCode, partId, orderNo, lineId: line!.id, addressId: address!.id };
  }).pipe(Effect.orDie);

type OrderLine = Effect.Success<ReturnType<typeof orderLine>>;

/** The back-to-back PO for the line, sent, due `dueOn` and delivered to them or to us. */
const boughtFor = (line: OrderLine, deliverTo: "customer" | "company", dueOn: string) =>
  Effect.gen(function* () {
    const supplierCode = yield* fixtures.supplier();
    const poNo = yield* (yield* Sequences).next("purchase");
    yield* sql`
      INSERT INTO purchase_orders (po_no, type, category, supplier_code, deliver_to,
                                   customer_delivery_address_id, sales_order_no)
      VALUES (${poNo}, 'back_to_back', 'bought_in', ${supplierCode}, ${deliverTo},
              ${deliverTo === "customer" ? line.addressId : null}, ${line.orderNo})
    `;
    const [po] = yield* sql<{ id: number }>`
      INSERT INTO purchase_order_lines (po_no, line_no, part_id, quantity, sales_order_line_id,
                                        due_on)
      VALUES (${poNo}, 1, ${line.partId}, 100, ${line.lineId}, ${dueOn}::date)
      RETURNING id
    `;
    return { poNo, poLineId: po!.id, supplierCode };
  }).pipe(Effect.orDie);

const stocked = (partId: number, quantity = 100, movedOn?: IsoDate) =>
  Effect.gen(function* () {
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity,
      unitCost: 1,
      reference: "ZZ stock",
      ...(movedOn === undefined ? {} : { movedOn }),
    });
  });

layer(testLayer(Layer.mergeAll(RpcHandlers, OrderStatusHandlers)), { timeout: 30_000 })(
  "office follow-ups",
  (it) => {
    it("receives a drop-shipped PO without stock, closing it with nothing to chase", function* () {
      const line = yield* orderLine("2033-04-01");
      const { poNo, poLineId } = yield* boughtFor(line, "customer", "2033-03-28");
      const watcher = yield* staff(["readonly"], "ZZ Desk");
      yield* rpc
        .setRecordWatch({ kind: "salesOrder", key: String(line.orderNo), watching: true })
        .pipe(as(watcher));

      const receipt = yield* rpc.receiveGoods({
        poNo,
        directToCustomer: true,
        lines: [{ poLineId, quantity: 100 }],
      });
      expect(receipt).toMatchObject({ directToCustomer: true });
      expect(receipt.lines[0]).toMatchObject({ quantity: 100 });
      const po = yield* rpc.getPurchaseOrder({ poNo });
      expect(po.status).toBe("complete");
      expect(po.lines[0]).toMatchObject({ receivedQty: 100, status: "complete" });

      // Nothing arrived here, and there is no rest to ask for.
      const pallets = yield* sql`SELECT id FROM pallets WHERE part_id = ${line.partId}`;
      expect(pallets).toEqual([]);
      const followUps = yield* sql`
        SELECT id FROM purchase_follow_ups WHERE po_line_id = ${poLineId}
      `;
      expect(followUps).toEqual([]);
      const { notifications } = yield* rpc.listNotifications({}).pipe(as(watcher));
      expect(notifications.map((n) => n.excerpt)).toEqual([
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
      const line = yield* orderLine("2033-04-01");
      const { poNo, poLineId } = yield* boughtFor(line, "customer", "2033-03-28");
      const lines = [{ poLineId, quantity: 100 }] as const;

      // Into stock is still the dock's, on this PO too.
      for (const input of [
        { poNo, lines },
        { poNo, lines, directToCustomer: false },
      ]) {
        expect(yield* rpc.receiveGoods(input).pipe(desk, Effect.flip)).toMatchObject({
          _tag: "Forbidden",
          permission: "goods.receive",
        });
      }
      // Nor can it pass goods that come to us off as the customer's.
      const ours = yield* boughtFor(yield* orderLine("2033-04-01"), "company", "2033-03-28");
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
      const { poNo, poLineId, supplierCode } = yield* boughtFor(
        yield* orderLine("2033-04-01"),
        "customer",
        "2033-03-28",
      );
      const lines = [{ poLineId, quantity: 100 }] as const;
      const record = rpc.receiveGoods({ poNo, directToCustomer: true, lines }).pipe(desk);
      const { grnNo } = yield* record;

      const unexplained = rpc.cancelGoodsReceipt({ grnNo, reason: "  " });
      yield* unexplained.pipe(desk, refusedAs("ValidationFailed"));
      const reason = "ZZ the truck never came";
      yield* rpc.cancelGoodsReceipt({ grnNo, reason }).pipe(desk);
      const po = yield* rpc.getPurchaseOrder({ poNo });
      expect(po.lines[0]).toMatchObject({ receivedQty: 0, status: "open" });
      const history = yield* rpc.listRecordHistory({
        kind: "goodsReceipt",
        key: String(grnNo),
      });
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
      const ours = yield* boughtFor(yield* orderLine("2033-04-01"), "company", "2033-03-28");
      const dock = yield* rpc.receiveGoods({
        poNo: ours.poNo,
        lines: [{ poLineId: ours.poLineId, quantity: 100 }],
      });
      const dockReceipt = rpc.cancelGoodsReceipt({ grnNo: dock.grnNo, reason });
      expect(yield* dockReceipt.pipe(desk, Effect.flip)).toMatchObject({
        _tag: "Forbidden",
        permission: "goods.receive",
      });
    });

    it("puts goods into stock unless the PO delivers to the customer", function* () {
      const line = yield* orderLine("2033-04-01");
      const { poNo, poLineId } = yield* boughtFor(line, "company", "2033-03-28");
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
      const { poNo, poLineId, supplierCode } = yield* boughtFor(
        line,
        "company",
        addDays(today, -7),
      );
      const watcher = yield* staff(["readonly"], "ZZ Desk");
      yield* rpc
        .setRecordWatch({ kind: "salesOrder", key: String(line.orderNo), watching: true })
        .pipe(as(watcher));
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
      const view = yield* rpc.getOrderStatus({ token });
      expect(view.orders[0]!.lines[0]!.eta).toBe(eta);
      const { notifications } = yield* rpc.listNotifications({}).pipe(as(watcher));
      expect(notifications.map((n) => n.excerpt)).toEqual([
        expect.stringContaining(`Goods on PO ${poNo} are now expected after the order is due`),
      ]);
    });

    it("tells an order's watchers when a sundry PO bought for it arrives", function* () {
      const line = yield* orderLine("2033-04-01");
      const watcher = yield* staff(["readonly"], "ZZ Desk");
      yield* rpc
        .setRecordWatch({ kind: "salesOrder", key: String(line.orderNo), watching: true })
        .pipe(as(watcher));
      const po = yield* rpc.createPurchaseOrder({
        type: "sundry",
        supplierCode: (yield* fixtures.supplier()) as never,
        salesOrderNo: line.orderNo,
        lines: [{ description: "ZZ tape", quantity: 5, price: 1 }],
      });
      yield* rpc.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.lines[0]!.id, quantity: 5 }],
      });
      const { notifications } = yield* rpc.listNotifications({}).pipe(as(watcher));
      expect(notifications.map((n) => n.excerpt)).toEqual([
        expect.stringContaining(`Goods arrived on PO ${po.poNo}`),
      ]);
    });

    it("lists a late order line with no job, whom to tell and what happens next", function* () {
      // Due long ago, so it is among the first listed.
      const line = yield* orderLine("2001-02-05");
      const [contact] = yield* sql<{ id: number }>`
        INSERT INTO contacts (customer_code, forename, surname, phone, email)
        VALUES (${line.customerCode}, 'ZZ', 'Buyer', '604 555 0100', 'zz-buyer@example.com')
        RETURNING id
      `;
      yield* sql`
        UPDATE sales_orders SET contact_id = ${contact!.id} WHERE order_no = ${line.orderNo}
      `;
      yield* rpc.amendOrderLine({
        lineId: line.lineId,
        dueOn: day("2001-02-09"),
        dueReason: "board",
      });
      const find = rpc
        .jobsAtRisk({ asOf: day("2033-01-01") })
        .pipe(
          Effect.map(({ moved }) => moved!.rows.find((r) => r.salesOrderLineId === line.lineId)),
        );
      const listed = (yield* find)!;
      expect(listed).toMatchObject({
        orderNo: line.orderNo,
        woNo: null,
        customerCode: line.customerCode,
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

      const owner = yield* staff(["sales"], "ZZ Owner");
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
      yield* rpc.setLateOrderStep({
        salesOrderLineId: line.lineId,
        nextStep: "",
        owner: null,
      });
      expect(yield* find).toMatchObject({ nextStep: "", owner: null, ownerName: null });
      // The order's History keeps the step after it is taken off.
      const history = yield* rpc.listRecordHistory({
        kind: "salesOrder",
        key: String(line.orderNo),
      });
      expect(
        history.entries.filter((e) => e.table === "late_order_steps").map((e) => e.action),
      ).toEqual(["delete", "insert"]);
      yield* rpc
        .setLateOrderStep({ salesOrderLineId: 2_000_000_000, nextStep: "ZZ", owner: null })
        .pipe(refusedAs("NotFound"));
    });

    it("fills in the ship-to's usual carrier, else the customer's, on a carrier BOL", function* () {
      const line = yield* orderLine("2033-04-01");
      yield* stocked(line.partId);
      yield* rpc.updateCustomer({
        code: line.customerCode as never,
        carrierName: "ZZ Freight",
        freightBillTo: "ZZ Third Party, acct 1",
        freightClass: "55",
      });
      yield* sql`
        UPDATE delivery_addresses SET freight_bill_to = 'ZZ Site payer' WHERE id = ${line.addressId}
      `;
      const ship = (given: object) =>
        rpc.createDespatch({
          customerCode: line.customerCode as never,
          lines: [{ salesOrderLineId: line.lineId, quantity: 10 }],
          ...given,
        });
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
      const line = yield* orderLine("2033-04-01");
      yield* stocked(line.partId);
      const customerCode = line.customerCode as never;
      yield* rpc.updateCustomer({ code: customerCode, creditStatus: "on_stop" });
      const by = rpc
        .listDespatchableLines({ customerCode })
        .pipe(Effect.map(([row]) => row!.stopOverriddenBy));
      expect(yield* by).toBeNull();
      // An override for an order lets no shipment through.
      yield* rpc.createCreditOverride({ customerCode, kind: "order", reason: "ZZ paid" });
      expect(yield* by).toBeNull();
      const boss = yield* staff(["accounts"], "ZZ Credit");
      yield* rpc
        .createCreditOverride({ customerCode, kind: "despatch", reason: "ZZ paid" })
        .pipe(as(boss));
      expect(yield* by).toBe("ZZ Credit");
      yield* rpc.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: line.lineId, quantity: 10 }],
      });
      expect(yield* by).toBeNull();
    });

    it("corrects a BOL and its pending invoice, but never an issued one", function* () {
      const line = yield* orderLine("2033-04-01", { palletPrice: 11 });
      const today = businessDate();
      yield* stocked(line.partId, 100, addDays(today, -5));
      const made = yield* rpc.createDespatch({
        customerCode: line.customerCode as never,
        despatchDate: today,
        palletCount: 2,
        grossWeight: 500,
        lines: [{ salesOrderLineId: line.lineId, quantity: 100 }],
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
      yield* rpc
        .correctDespatch({ despatchNo, despatchDate: today })
        .pipe(refusedAs("InvalidState"));
      const after = yield* rpc.correctDespatch({
        despatchNo,
        palletCount: 4,
        updateInvoice: true,
      });
      expect(after).toMatchObject({ palletCount: 4, palletsBilled: 3 });
      expect((yield* invoice).goodsTotal).toBeCloseTo(goods + 11, 2);

      // Who changed what is kept.
      const history = yield* rpc.listRecordHistory({
        kind: "despatch",
        key: String(despatchNo),
      });
      expect(JSON.stringify(history)).toContain("640");
    });

    it("lists the pickups that are ready and nobody has collected", function* () {
      const line = yield* orderLine("2033-04-01");
      // Somebody's order: nobody's would tell the whole order desk, other tests' people too.
      const seller = yield* staff(["sales"], "ZZ Seller");
      yield* sql`UPDATE sales_orders SET created_by = ${seller.id} WHERE order_no = ${line.orderNo}`;
      yield* stocked(line.partId);
      const customerCode = line.customerCode as never;
      const { despatchNo } = yield* rpc.createDespatch({
        customerCode,
        deliveryMethod: "pickup",
        lines: [{ salesOrderLineId: line.lineId, quantity: 10 }],
      });
      const waiting = rpc
        .pageDespatches({ customerCode, readyForPickup: true })
        .pipe(Effect.map(({ rows }) => rows.map((d) => d.despatchNo)));
      expect(yield* waiting).toEqual([]);
      yield* rpc.setReadyForPickup({ despatchNo, ready: true });
      expect(yield* waiting).toEqual([despatchNo]);
      expect((yield* rpc.workQueues({ asOf: businessDate() })).pickupsWaiting).toBeGreaterThan(0);
      yield* sql`
        INSERT INTO stop_deliveries (despatch_no, outcome, receiver_name, note, captured_at,
                                     idempotency_key)
        VALUES (${despatchNo}, 'delivered', 'ZZ Collector', '', now(), ${`zz-pickup-${despatchNo}`})
      `;
      expect(yield* waiting).toEqual([]);
    });

    it("shows the customer the carrier, its PRO number and the proof staff let them see", function* () {
      const line = yield* orderLine("2033-04-01");
      yield* stocked(line.partId);
      const { token } = yield* rpc.createStatusLink({ orderNo: line.orderNo });
      const { despatchNo } = yield* rpc.createDespatch({
        customerCode: line.customerCode as never,
        deliveryMethod: "carrier",
        haulier: "ZZ Freight",
        proNumber: "ZZ-PRO-1",
        lines: [{ salesOrderLineId: line.lineId, quantity: 10 }],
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
      const line = yield* orderLine("2033-04-01");
      yield* stocked(line.partId);
      const customerCode = line.customerCode as never;
      // The customer asks for one, the ship-to for the other: both hold.
      yield* rpc.updateCustomer({ code: customerCode, notifyBeforeShipping: true });
      yield* sql`
          UPDATE delivery_addresses SET invoice_before_shipping = true WHERE id = ${line.addressId}
        `;
      const [ready] = yield* rpc.listDespatchableLines({ customerCode });
      expect(ready).toMatchObject({ notifyBeforeShipping: true, invoiceBeforeShipping: true });

      const lines = [{ salesOrderLineId: line.lineId, quantity: 10 }];
      const ship = (answers: object) => rpc.createDespatch({ customerCode, lines, ...answers });
      yield* ship({}).pipe(refusedAs("ValidationFailed", "Tell the customer"));
      const half = yield* ship({ customerNotified: true }).pipe(Effect.flip);
      expect(half).toMatchObject({ message: expect.stringContaining("the invoice") });
      expect(yield* ship({ customerNotified: true, invoiceSentFirst: true })).toMatchObject({
        customerNotified: true,
        invoiceSentFirst: true,
      });

      // A draft can be prepared before anyone is told; it is confirming it that ships.
      const draft = yield* rpc.createDraftDespatch({ customerCode, lines });
      expect(draft).toMatchObject({ notifyBeforeShipping: true, invoiceBeforeShipping: true });
      const confirm = (answers: object) =>
        rpc.confirmDraftDespatch({ draftNo: draft.draftNo, ...answers });
      yield* confirm({ customerNotified: true }).pipe(refusedAs("ValidationFailed"));
      yield* confirm({ customerNotified: true, invoiceSentFirst: true });
    });

    it("gives the driver the ship-to's note, else the customer's, unless one is typed", function* () {
      const line = yield* orderLine("2033-04-01");
      yield* stocked(line.partId);
      const customerCode = line.customerCode as never;
      const ship = (given: object = {}) =>
        rpc.createDespatch({
          customerCode,
          lines: [{ salesOrderLineId: line.lineId, quantity: 10 }],
          ...given,
        });
      yield* rpc.updateCustomer({ code: customerCode, driverNote: "ZZ mind the dog" });
      expect((yield* ship()).driverNote).toBe("ZZ mind the dog");
      yield* sql`
          UPDATE delivery_addresses SET driver_note = 'ZZ low wire, call 519-555-0142'
          WHERE id = ${line.addressId}
        `;
      const { despatchNo, driverNote } = yield* ship();
      expect(driverNote).toBe("ZZ low wire, call 519-555-0142");
      expect((yield* ship({ driverNote: "" })).driverNote).toBe("");

      // Whoever may not see contacts gets it without the number, on the BOL and the trip.
      const floor = asRoles(["shopfloor"]);
      const seen = yield* rpc.getDespatch({ despatchNo }).pipe(floor);
      expect(seen.driverNote).not.toContain("555");
      const truck = yield* rpc.saveTruck({
        code: zz("T"),
        name: "ZZ Truck",
        floorSpots: 10,
        maxWeightLb: 40_000,
      });
      const trip = yield* rpc.createTrip({
        tripDate: day("2033-04-06"),
        truckCode: truck.code,
      });
      yield* rpc.setTripStops({ tripNo: trip.tripNo, stops: [{ despatchNo }] });
      const sheet = yield* rpc.getTrip({ tripNo: trip.tripNo });
      expect(sheet.stops[0]!.driverNote).toBe("ZZ low wire, call 519-555-0142");
      const theirs = yield* rpc.getTrip({ tripNo: trip.tripNo }).pipe(floor);
      expect(theirs.stops[0]!.driverNote).not.toContain("555");
    });

    it("keeps how a line sits on its pallets, on the BOL and its invoice", function* () {
      const line = yield* orderLine("2033-04-01");
      yield* stocked(line.partId, 40);
      yield* stocked(line.partId, 60);
      const customerCode = line.customerCode as never;
      const ship = (quantity: number, given: object = {}, bol: object = {}) =>
        rpc.createDespatch({
          customerCode,
          lines: [{ salesOrderLineId: line.lineId, quantity, ...given }],
          ...bol,
        });
      const typed = [
        { pallets: 3, quantity: 6 },
        { pallets: 1, quantity: 7 },
      ];
      yield* ship(20, { palletGroups: typed }).pipe(refusedAs("ValidationFailed"));
      const made = yield* ship(25, { palletGroups: typed });
      expect(made.lines[0]).toMatchObject({ palletCount: 4, palletGroups: typed });
      const invoice = yield* rpc.getInvoice({ invoiceNo: made.invoiceNo! });
      expect(invoice.lines[0]!.palletGroups).toEqual(typed);
      expect(invoice.stillages).toBe(4);

      // Counted again, a breakdown that no longer makes the count is dropped.
      const [bolLine] = made.lines;
      const recounted = yield* rpc.correctDespatch({
        despatchNo: made.despatchNo,
        linePallets: [{ despatchLineId: bolLine!.id, palletCount: 5 }],
      });
      expect(recounted.lines[0]).toMatchObject({ palletCount: 5, palletGroups: [] });

      // With nothing typed, the stock pallets say it, unless the count says otherwise.
      const derived = yield* ship(35);
      expect(derived.lines[0]!.palletGroups).toEqual([
        { pallets: 1, quantity: 20 },
        { pallets: 1, quantity: 15 },
      ]);
      const lump = yield* ship(20, {}, { palletCount: 3 });
      expect(lump.lines[0]!.palletGroups).toEqual([]);
    });

    it.rolledBack(
      "marks an invoice to the United States with its origin, maker and pallet weight",
      function* () {
        const line = yield* orderLine("2033-04-01");
        yield* stocked(line.partId);
        const customerCode = line.customerCode as never;
        yield* rpc.updateCompanySettings({
          usInvoiceOrigin: "Product of Canada",
          usInvoiceMaker: "Manufactured by ZZ Boxes",
        });
        const invoiced = Effect.gen(function* () {
          const { invoiceNo } = yield* rpc.createDespatch({
            customerCode,
            palletCount: 2,
            grossWeight: 501,
            lines: [{ salesOrderLineId: line.lineId, quantity: 10 }],
          });
          return yield* rpc.getInvoice({ invoiceNo: invoiceNo! });
        });
        // In Canada there is nothing to say.
        const home = yield* invoiced;
        expect(home.weightPerPallet).toBeNull();
        expect(home.lines[0]!.originMarks).toEqual([]);

        yield* sql`
          UPDATE delivery_addresses SET region = 'NY', country = 'US' WHERE id = ${line.addressId}
        `;
        const abroad = yield* invoiced;
        expect(abroad.weightPerPallet).toBe(250.5);
        expect(abroad.lines[0]!.originMarks).toEqual([
          "Product of Canada",
          "Manufactured by ZZ Boxes",
        ]);

        // Issued, it goes by the address it was issued with.
        yield* rpc.issueInvoices({ invoiceNos: [abroad.invoiceNo] });
        const moveTo = (region: string, country: string) => sql`
            UPDATE delivery_addresses SET region = ${region}, country = ${country}
            WHERE id = ${line.addressId}
          `;
        yield* moveTo("BC", "CA");
        expect(yield* rpc.getInvoice({ invoiceNo: abroad.invoiceNo })).toMatchObject({
          weightPerPallet: 250.5,
          lines: [{ originMarks: ["Product of Canada", "Manufactured by ZZ Boxes"] }],
        });
        yield* moveTo("NY", "US");

        // Bought in from elsewhere, it is that country's, and we didn't make it.
        yield* sql`
          UPDATE spec_versions SET bought_in = true
          WHERE id = (SELECT spec_version_id FROM parts WHERE id = ${line.partId})
        `;
        yield* sql`
          UPDATE specs SET origin_country = 'MX' WHERE id = (
            SELECT v.spec_id FROM parts p JOIN spec_versions v ON v.id = p.spec_version_id
            WHERE p.id = ${line.partId})
        `;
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
      const woNo = yield* (yield* Sequences).next("job");
      yield* sql`
          INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
          VALUES (${woNo}, ${past.lineId}, ${past.partId}, 100, '1990-01-02')
        `;
      const after = yield* lists;
      expect(after.overdueLines!.rows.map((l) => l.orderNo)).not.toContain(past.orderNo);
      expect(after.overdue.rows.map((j) => j.woNo)).toContain(woNo);
    });

    it("says what a load tag needs for a pallet no job made", function* () {
      const line = yield* orderLine("2033-04-01");
      const { poNo, poLineId } = yield* boughtFor(line, "company", "2033-03-28");
      yield* rpc.receiveGoods({ poNo, lines: [{ poLineId, quantity: 100 }] });
      const [bought] = yield* sql<{ id: number }>`
          SELECT id FROM pallets WHERE part_id = ${line.partId}
        `;
      const other = yield* orderLine("2033-04-01");
      yield* stocked(other.partId, 30);
      const [counted] = yield* sql<{ id: number }>`
          SELECT id FROM pallets WHERE part_id = ${other.partId}
        `;
      const tags = yield* rpc.listLoadTags({
        palletIds: [counted!.id, 2_000_000_000, bought!.id],
      });
      // In the order asked for, and one that is gone is left out.
      expect(tags.map((t) => t.palletId)).toEqual([counted!.id, bought!.id]);
      expect(tags[0]).toMatchObject({ quantity: 30, woNo: null, orderNo: null });
      // Bought for an order, it is that order's.
      expect(tags[1]).toMatchObject({
        quantity: 100,
        woNo: null,
        orderNo: line.orderNo,
        customerPo: "PO-ZZ7",
        deliverTo: "ZZ Site",
      });
    });
  },
);
