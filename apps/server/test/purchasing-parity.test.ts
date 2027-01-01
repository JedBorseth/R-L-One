import { expect, layer } from "@effect/vitest";
import {
  type IsoDate,
  PurchasingRpcs,
  permissionsFor,
  SalesOrderRpcs,
  StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { as, fixtures, rolledBack, testLayer, testUser, zz } from "./support.ts";

/**
 * Purchasing parity with OrderlineBOX: the collection schedule's linked order, pallets and
 * area (PCKe019, PCKt025, PCKt029), one delivery note over several POs (PCKt029), receiving
 * against a complete line and costing a foreign PO's stock at home prices (PCKt006),
 * back-to-back orders and POs delivered to the customer (PCKt018), a sundry PO's sales order
 * (POPt001), board POs held to the supplier's grades and the blank deliver-to (PCKt005), and
 * Board Shortages' due range and stock list (PCKe009).
 */

const TestLive = testLayer(Layer.mergeAll(PurchasingHandlers, SalesOrderHandlers));

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );
const decodeNumbers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.Number })),
);
const numberOf = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeNumbers),
    Effect.map((r) => r[0]?.value ?? 0),
    Effect.orDie,
  );

const DUE = "2027-03-01" as IsoDate;
const REQUIRED = "2027-02-22" as IsoDate;

/** A bought-in spec of `customerCode` packed 100 to a pallet, with its finished part. */
const boughtInItem = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const spec = yield* fixtures.spec(customerCode, { boughtIn: true });
    yield* sql`UPDATE spec_versions SET pallet_qty = 100 WHERE id = ${spec.specVersionId}`.pipe(
      Effect.orDie,
    );
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    return { ...spec, partId };
  });

layer(TestLive)("purchasing parity", (it) => {
  it.effect("enters a back-to-back order and its PO together, and the PO follows the line", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const sales = yield* RpcTest.makeClient(SalesOrderRpcs);
      const customerCode = yield* fixtures.customer();
      const supplierCode = yield* fixtures.supplier();
      const item = yield* boughtInItem(customerCode);
      // The supplier's price on file fills what the order leaves out.
      yield* client.upsertSupplierPartPrice({
        supplierCode,
        partId: item.partId,
        price: 0.8,
        supplierRef: "ZZ-SUP-1",
      });

      const made = yield* client.enterBackToBackOrder({
        customerCode,
        customerPo: "ZZPO-77",
        supplierCode,
        lines: [
          { specNo: item.specNo, quantity: 250, sellPrice: 2, dueOn: DUE, requiredBy: REQUIRED },
        ],
      });
      const po = made.purchaseOrder;
      expect(po).toMatchObject({ type: "back_to_back", salesOrderNo: made.salesOrderNo });
      const [poLine] = po.lines;
      expect(poLine).toMatchObject({
        quantity: 250,
        price: 0.8,
        dueOn: REQUIRED,
        supplierRef: "ZZ-SUP-1",
        partId: item.partId,
      });
      const order = yield* sales.getSalesOrder({ orderNo: made.salesOrderNo });
      expect(order.lines).toHaveLength(1);
      expect(poLine!.salesOrderLineId).toBe(order.lines[0]!.id);

      // The collection schedule's columns: linked order line, its due date, customer PO,
      // pallets (250 at 100 a pallet) and area (250 blanks of 293 x 736 sixteenths).
      const [bookLine] = yield* client.listPurchaseOrderLines({ poNo: po.poNo });
      expect(bookLine).toMatchObject({
        customerCode,
        linkedOrderNo: made.salesOrderNo,
        linkedOrderLineNo: 1,
        linkedDueOn: DUE,
        customerPo: "ZZPO-77",
        pallets: 3,
      });
      expect(bookLine!.areaFt2).toBeCloseTo((250 * 293 * 736) / 256 / 144, 1);

      // A later change to the sales quantity flows to the PO line.
      yield* sales.updateOrderLine({ lineId: order.lines[0]!.id, quantity: 300 });
      const after = yield* client.getPurchaseOrder({ poNo: po.poNo });
      expect(after.lines[0]!.quantity).toBe(300);

      // A PO line ordered in other terms is the buyer's: it is left alone.
      yield* client.updatePurchaseOrderLine({ id: poLine!.id, quantity: 3, unitCode: "EAC" });
      yield* sales.updateOrderLine({ lineId: order.lines[0]!.id, quantity: 350 });
      expect((yield* client.getPurchaseOrder({ poNo: po.poNo })).lines[0]!.quantity).toBe(3);

      // All or nothing: a supplier that does not exist leaves no sales order behind.
      const before = yield* numberOf(sql`
        SELECT count(*)::int AS value FROM sales_orders WHERE customer_code = ${customerCode}
      `);
      const refused = yield* client
        .enterBackToBackOrder({
          customerCode,
          supplierCode: zz("S"),
          lines: [{ specNo: item.specNo, quantity: 100, dueOn: DUE }],
        })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("NotFound");
      const afterRefusal = yield* numberOf(sql`
        SELECT count(*)::int AS value FROM sales_orders WHERE customer_code = ${customerCode}
      `);
      expect(afterRefusal).toBe(before);
    }),
  );

  it.effect("dates a back-to-back order and its PO the day the order was placed", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const sales = yield* RpcTest.makeClient(SalesOrderRpcs);
      const customerCode = yield* fixtures.customer();
      const supplierCode = yield* fixtures.supplier();
      const item = yield* boughtInItem(customerCode);
      const placed = "2026-11-02" as IsoDate;

      const made = yield* client.enterBackToBackOrder({
        customerCode,
        supplierCode,
        orderDate: placed,
        lines: [{ specNo: item.specNo, quantity: 100, sellPrice: 2, supplierPrice: 1, dueOn: DUE }],
      });
      expect(made.purchaseOrder.orderDate).toBe(placed);
      const order = yield* sales.getSalesOrder({ orderNo: made.salesOrderNo });
      expect(order.orderDate).toBe(placed);
    }),
  );

  it.effect("delivers a back-to-back PO to where its sales order goes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const customerCode = yield* fixtures.customer();
      const supplierCode = yield* fixtures.supplier();
      const item = yield* boughtInItem(customerCode);
      yield* sql`
        UPDATE customers SET address_lines = ${["9 ZZ Head Office"]}, city = 'Hometown',
                             phone = '604-555-0100'
        WHERE code = ${customerCode}
      `.pipe(Effect.orDie);
      const address = (code: string, number: number, name: string, street: string) =>
        firstId(sql`
          INSERT INTO delivery_addresses (customer_code, number, name, address_lines, city, region)
          VALUES (${code}, ${number}, ${name}, ${[street]}, 'Testville', 'BC')
          RETURNING id
        `);
      const site = yield* address(customerCode, 1, "ZZ Site", "1 ZZ Road");
      const yard = yield* address(customerCode, 2, "ZZ Yard", "2 ZZ Lane");
      const lines = [{ specNo: item.specNo, quantity: 100, sellPrice: 2, dueOn: DUE }] as const;

      // Entered to the customer: the PO goes to the order's delivery address and gives it.
      const direct = (yield* client.enterBackToBackOrder({
        customerCode,
        supplierCode,
        customerPo: "ZZ-PO-77",
        deliveryAddressId: site,
        deliverTo: "customer",
        lines,
      })).purchaseOrder;
      expect(direct).toMatchObject({ deliverTo: "customer", customerDeliveryAddressId: null });
      // Their dock takes it in by their PO.
      expect(direct.customerPo).toBe("ZZ-PO-77");
      expect(direct.customerDeliveryAddress).toMatchObject({
        name: "ZZ Site",
        lines: ["1 ZZ Road"],
        city: "Testville",
        region: "BC",
      });

      // An order going to the account's own address sends the PO there.
      const account = (yield* client.enterBackToBackOrder({
        customerCode,
        supplierCode,
        deliverTo: "customer",
        lines,
      })).purchaseOrder;
      expect(account).toMatchObject({ deliverTo: "customer", customerDeliveryAddressId: null });
      expect(account.customerDeliveryAddress).toMatchObject({
        name: "Test Customer",
        lines: ["9 ZZ Head Office"],
        city: "Hometown",
      });

      // Delivered to us it carries no customer address, until it is switched on the PO.
      const made = yield* client.enterBackToBackOrder({
        customerCode,
        supplierCode,
        deliveryAddressId: site,
        lines,
      });
      const poNo = made.purchaseOrder.poNo;
      expect(made.purchaseOrder).toMatchObject({ deliverTo: "company" });
      expect(made.purchaseOrder.customerDeliveryAddress).toBeNull();
      expect(made.purchaseOrder.customerPo).toBe("");
      const switched = yield* client.updatePurchaseOrder({ poNo, deliverTo: "customer" });
      expect(switched.customerDeliveryAddressId).toBeNull();
      expect(switched.customerDeliveryAddress?.name).toBe("ZZ Site");

      // The PO follows its order: moved to another address, the PO gives the new one.
      yield* sql`
        UPDATE sales_orders SET delivery_address_id = ${yard} WHERE order_no = ${made.salesOrderNo}
      `.pipe(Effect.orDie);
      expect((yield* client.getPurchaseOrder({ poNo })).customerDeliveryAddress).toMatchObject({
        name: "ZZ Yard",
        lines: ["2 ZZ Lane"],
      });

      // A PO can name one of the customer's addresses instead, and then stays on it; another
      // customer's is refused, and so is a sales order of another customer's while it does.
      const named = yield* client.updatePurchaseOrder({ poNo, customerDeliveryAddressId: site });
      expect(named.customerDeliveryAddress?.name).toBe("ZZ Site");
      const otherCustomer = yield* fixtures.customer();
      const elsewhere = yield* address(otherCustomer, 1, "ZZ Elsewhere", "3 ZZ Way");
      const wrong = yield* client
        .updatePurchaseOrder({ poNo, customerDeliveryAddressId: elsewhere })
        .pipe(Effect.flip);
      expect(wrong._tag).toBe("ValidationFailed");
      const otherItem = yield* boughtInItem(otherCustomer);
      const otherOrder = yield* client.enterBackToBackOrder({
        customerCode: otherCustomer,
        supplierCode,
        lines: [{ specNo: otherItem.specNo, quantity: 100, sellPrice: 2, dueOn: DUE }],
      });
      const moved = yield* client
        .updatePurchaseOrder({ poNo, salesOrderNo: otherOrder.salesOrderNo })
        .pipe(Effect.flip);
      expect(moved._tag).toBe("ValidationFailed");
      // null goes back to following the order.
      const following = yield* client.updatePurchaseOrder({
        poNo,
        customerDeliveryAddressId: null,
      });
      expect(following.customerDeliveryAddress?.name).toBe("ZZ Yard");

      // A PO raised for an order line follows that line's order, and is refused another
      // customer's address. Without its sales order it has nowhere to go.
      const salesLine = yield* firstId(sql`
        SELECT id FROM sales_order_lines WHERE order_no = ${made.salesOrderNo}
      `);
      const forLine = yield* client.createPurchaseOrder({
        type: "back_to_back",
        supplierCode,
        deliverTo: "customer",
        lines: [{ salesOrderLineId: salesLine, quantity: 100 }],
      });
      expect(forLine.salesOrderNo).toBe(made.salesOrderNo);
      expect(forLine.customerDeliveryAddress?.name).toBe("ZZ Yard");
      const wrongOnCreate = yield* client
        .createPurchaseOrder({
          type: "back_to_back",
          supplierCode,
          deliverTo: "customer",
          customerDeliveryAddressId: elsewhere,
          lines: [{ salesOrderLineId: salesLine, quantity: 100 }],
        })
        .pipe(Effect.flip);
      expect(wrongOnCreate._tag).toBe("ValidationFailed");
      const orphaned = yield* client
        .updatePurchaseOrder({ poNo: forLine.poNo, salesOrderNo: null })
        .pipe(Effect.flip);
      expect(orphaned._tag).toBe("ValidationFailed");

      // Staff who may not see customer contact details get the name only.
      const noContacts = new StaffUser({
        id: testUser.id,
        email: testUser.email,
        name: testUser.name,
        roles: ["purchasing"],
        permissions: permissionsFor(["purchasing"]).filter((p) => p !== "contacts.view"),
      });
      const hidden = yield* client.getPurchaseOrder({ poNo }).pipe(as(noContacts));
      expect(hidden.customerDeliveryAddress).toMatchObject({
        name: "ZZ Yard",
        lines: [],
        city: "",
        phone: "",
      });

      // A PO for no sales order still needs an address named, and gives the one it names.
      const sundry = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ tape", quantity: 1, price: 5 }],
      });
      const noOrder = yield* client
        .updatePurchaseOrder({ poNo: sundry.poNo, deliverTo: "customer" })
        .pipe(Effect.flip);
      expect(noOrder._tag).toBe("ValidationFailed");
      const toSite = yield* client.updatePurchaseOrder({
        poNo: sundry.poNo,
        deliverTo: "customer",
        customerDeliveryAddressId: site,
      });
      expect(toSite.customerDeliveryAddress?.name).toBe("ZZ Site");
    }),
  );

  it.effect("ties a sundry PO to the sales order it is bought for, as a reference", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const customerCode = yield* fixtures.customer();
      const supplierCode = yield* fixtures.supplier();
      const item = yield* boughtInItem(customerCode);
      const orderNo = (yield* client.enterBackToBackOrder({
        customerCode,
        supplierCode,
        lines: [{ specNo: item.specNo, quantity: 100, sellPrice: 2, dueOn: DUE }],
      })).salesOrderNo;

      // OrderlineBOX's Manual Order box: the order is named on the PO, and must exist.
      const unknown = yield* client
        .createPurchaseOrder({ type: "sundry", supplierCode, salesOrderNo: 999_999_999 })
        .pipe(Effect.flip);
      expect(unknown).toMatchObject({ _tag: "NotFound", entity: "SalesOrder" });
      const po = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        salesOrderNo: orderNo,
        lines: [{ description: "ZZ corner protectors", quantity: 20, price: 1.5 }],
      });
      expect(po).toMatchObject({ type: "sundry", salesOrderNo: orderNo, deliverTo: "company" });
      expect(po.lines[0]).toMatchObject({
        partId: null,
        worksOrderNo: null,
        salesOrderLineId: null,
      });

      // Its lines show among the order's purchases, through the PO: no order line is named.
      const ofOrder = yield* client.listPurchaseOrderLines({ salesOrderNo: orderNo });
      expect(ofOrder.find((l) => l.poNo === po.poNo)).toMatchObject({
        description: "ZZ corner protectors",
        linkedOrderNo: orderNo,
        linkedOrderLineNo: null,
      });

      // A reference only: it does not make the PO one that follows the order to the customer.
      const toCustomer = yield* client
        .updatePurchaseOrder({ poNo: po.poNo, deliverTo: "customer" })
        .pipe(Effect.flip);
      expect(toCustomer._tag).toBe("ValidationFailed");

      // Changed, checked and cleared on the header.
      const wrong = yield* client
        .updatePurchaseOrder({ poNo: po.poNo, salesOrderNo: 999_999_999 })
        .pipe(Effect.flip);
      expect(wrong).toMatchObject({ _tag: "NotFound", entity: "SalesOrder" });
      const cleared = yield* client.updatePurchaseOrder({ poNo: po.poNo, salesOrderNo: null });
      expect(cleared.salesOrderNo).toBeNull();
      const offOrder = yield* client.listPurchaseOrderLines({ salesOrderNo: orderNo });
      expect(offOrder.some((l) => l.poNo === po.poNo)).toBe(false);
      const again = yield* client.updatePurchaseOrder({ poNo: po.poNo, salesOrderNo: orderNo });
      expect(again.salesOrderNo).toBe(orderNo);
    }),
  );

  it.effect("receives against a complete line only once confirmed", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const po = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ tape", quantity: 10, price: 2 }],
      });
      const lineId = po.lines[0]!.id;
      yield* client.receiveGoods({ poNo: po.poNo, lines: [{ poLineId: lineId, quantity: 10 }] });

      const refused = yield* client
        .receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: lineId, quantity: 1, acceptOverReceipt: true }],
        })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");

      yield* client.receiveGoods({
        poNo: po.poNo,
        lines: [
          { poLineId: lineId, quantity: 1, acceptOverReceipt: true, acceptCompleteLine: true },
        ],
      });
      const line = (yield* client.getPurchaseOrder({ poNo: po.poNo })).lines[0]!;
      expect(line).toMatchObject({ status: "complete", receivedQty: 11 });
    }),
  );

  it.effect("costs a foreign PO's received stock in the home currency", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      yield* fixtures.referenceCode("currency", "USD");
      const supplierCode = yield* fixtures.supplier();
      const { partId, materialId } = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplierCode, materialId);
      // 48" x 80" is 26.667 ft²: $100/MSF is $2.6667 a sheet, CAD 3.60 at 1.35.
      const po = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        currencyCode: "USD",
        exchangeRate: 1.35,
        lines: [{ partId, quantity: 10, price: 100 }],
      });
      const grn = yield* client.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.lines[0]!.id, quantity: 10 }],
      });
      const cost = yield* numberOf(sql`
        SELECT unit_cost::float8 AS value FROM pallets WHERE id = ${grn.lines[0]!.palletIds[0]!}
      `);
      expect(cost).toBeCloseTo(3.6, 3);
    }),
  );

  it.effect("never receives a foreign PO with no rate at one-for-one", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      yield* fixtures.referenceCode("currency", "USD");
      yield* fixtures.referenceCode("currency", "ZZE");
      // Before any PO number: the other files that set today's rate take it first too.
      yield* sql`
        INSERT INTO fx_rates (rate_date, rate) VALUES (current_date, 1.35)
        ON CONFLICT (rate_date) DO NOTHING
      `.pipe(Effect.orDie);
      const supplierCode = yield* fixtures.supplier();
      const { partId, materialId } = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplierCode, materialId);
      const order = (currencyCode: string) =>
        client.createPurchaseOrder({
          type: "board",
          supplierCode,
          currencyCode,
          lines: [{ partId, quantity: 10, price: 100 }],
        });

      // A currency with no daily rate: refused until the buyer enters one.
      const other = yield* order("ZZE");
      const refused = yield* client
        .receiveGoods({ poNo: other.poNo, lines: [{ poLineId: other.lines[0]!.id, quantity: 10 }] })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");
      expect(JSON.stringify(refused)).toContain("has no exchange rate");

      // US dollars take the latest Bank of Canada rate and keep it on the PO.
      const rate = yield* numberOf(sql`
        SELECT rate::float8 AS value FROM fx_rates
        WHERE rate_date >= current_date - 7 ORDER BY rate_date DESC LIMIT 1
      `);
      const usd = yield* order("USD");
      const grn = yield* client.receiveGoods({
        poNo: usd.poNo,
        lines: [{ poLineId: usd.lines[0]!.id, quantity: 10 }],
      });
      expect((yield* client.getPurchaseOrder({ poNo: usd.poNo })).exchangeRate).toBe(rate);
      const cost = yield* numberOf(sql`
        SELECT unit_cost::float8 AS value FROM pallets WHERE id = ${grn.lines[0]!.palletIds[0]!}
      `);
      // 48" x 80" is 26.667 ft²: $100/MSF is US$2.6667 a sheet.
      expect(cost).toBeCloseTo(Math.round(2.6667 * rate * 10000) / 10000, 3);
    }).pipe(rolledBack),
  );

  it.effect("books one delivery note over several POs of the supplier, all or none", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const otherSupplier = yield* fixtures.supplier();
      const sundry = (code: string) =>
        client.createPurchaseOrder({
          type: "sundry",
          supplierCode: code,
          lines: [{ description: "ZZ gloves", quantity: 5, price: 1 }],
        });
      const a = yield* sundry(supplierCode);
      const b = yield* sundry(supplierCode);
      const other = yield* sundry(otherSupplier);

      const mixed = yield* client
        .receiveSupplierDelivery({
          supplierCode,
          supplierAdviceNo: "ZZDN-1",
          lines: [
            { poLineId: a.lines[0]!.id, quantity: 5 },
            { poLineId: other.lines[0]!.id, quantity: 5 },
          ],
        })
        .pipe(Effect.flip);
      expect(mixed._tag).toBe("ValidationFailed");
      expect((yield* client.getPurchaseOrder({ poNo: a.poNo })).lines[0]!.receivedQty).toBe(0);

      const delivery = {
        supplierCode,
        supplierAdviceNo: "ZZDN-2",
        idempotencyKey: zz("K"),
        lines: [
          { poLineId: b.lines[0]!.id, quantity: 2 },
          { poLineId: a.lines[0]!.id, quantity: 5 },
        ],
      };
      const receipts = yield* client.receiveSupplierDelivery(delivery);
      expect(receipts.map((r) => [r.poNo, r.supplierAdviceNo])).toEqual(
        [a.poNo, b.poNo].sort((x, y) => x - y).map((poNo) => [poNo, "ZZDN-2"]),
      );
      // A retry books nothing more.
      const again = yield* client.receiveSupplierDelivery(delivery);
      expect(again.map((r) => r.grnNo)).toEqual(receipts.map((r) => r.grnNo));
      expect((yield* client.getPurchaseOrder({ poNo: b.poNo })).lines[0]!.receivedQty).toBe(2);
      expect((yield* client.getPurchaseOrder({ poNo: a.poNo })).lines[0]!.status).toBe("complete");
    }),
  );

  it.effect(
    "holds a board PO to the grades its supplier supplies, and takes a blank deliver-to",
    () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(PurchasingRpcs);
        const supplierCode = yield* fixtures.supplier();
        const { partId, materialId } = yield* fixtures.boardPart();
        const refused = yield* client
          .createPurchaseOrder({ type: "board", supplierCode, lines: [{ partId, quantity: 5 }] })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("ValidationFailed");

        yield* fixtures.supplies(supplierCode, materialId);
        const po = yield* client.createPurchaseOrder({
          type: "board",
          supplierCode,
          deliverTo: "blank",
          lines: [{ partId, quantity: 5 }],
        });
        expect(po.deliverTo).toBe("blank");
      }),
  );

  it.effect("filters Board Shortages' jobs by due date", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const { materialId } = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplierCode, materialId);
      const customerCode = yield* fixtures.customer();
      const today = new Date().toISOString().slice(0, 10) as IsoDate;
      // Board Shortages' due range applies to the jobs proposed.
      const { supplierMaterialId } = yield* Effect.gen(function* () {
        const id = yield* firstId(sql`
          SELECT id FROM supplier_materials
          WHERE supplier_code = ${supplierCode} AND material_id = ${materialId}
        `);
        return { supplierMaterialId: id };
      });
      const millSpec = yield* fixtures.spec(customerCode);
      yield* sql`
        UPDATE spec_versions SET supplier_material_id = ${supplierMaterialId}
        WHERE id = ${millSpec.specVersionId}
      `.pipe(Effect.orDie);
      const millPart = yield* fixtures.finishedPart(millSpec.specVersionId, customerCode);
      const millJob = yield* firstId(sql`
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
        VALUES (next_number('sales_order'), ${millPart}, 100, current_date + 30)
        RETURNING wo_no AS id
      `);
      const proposed = (range: { dueFrom?: IsoDate; dueTo?: IsoDate }) =>
        client
          .listJobBoardProposals(range)
          .pipe(Effect.map((all) => all.some((p) => p.worksOrderNo === millJob)));
      expect(yield* proposed({})).toBe(true);
      expect(yield* proposed({ dueTo: today })).toBe(false);
      expect(yield* proposed({ dueFrom: today })).toBe(true);
    }),
  );
});
