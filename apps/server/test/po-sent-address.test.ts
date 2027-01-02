import { expect, layer } from "@effect/vitest";
import {
  type CustomerCode,
  CustomerRpcs,
  type IsoDate,
  PurchasingRpcs,
  permissionsFor,
  SalesOrderRpcs,
  StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { as, fixtures, testLayer, testUser } from "./support.ts";

/**
 * A PO the supplier delivers straight to the customer, sent, and then its order, its address or
 * its customer's account moves: the supplier has the old address on paper, so the goods would go
 * there (docs/departures.md, "A sent PO says when its address moves").
 */

const DUE = "2027-03-01" as IsoDate;

/** An order of 250 going to "ZZ Site", and its PO, with the clients to change them. */
const bought = (deliverTo: "customer" | "company" = "customer", toAccount = false) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
    const sales = yield* RpcTest.makeClient(SalesOrderRpcs);
    const customers = yield* RpcTest.makeClient(CustomerRpcs);
    const customerCode = (yield* fixtures.customer()) as CustomerCode;
    const supplierCode = yield* fixtures.supplier();
    const spec = yield* fixtures.spec(customerCode, { boughtIn: true });
    yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    yield* sql`
      UPDATE customers SET address_lines = ${["9 ZZ Head Office"]}, city = 'Hometown', region = 'BC'
      WHERE code = ${customerCode}
    `;
    const address = (name: string, city: string) =>
      customers.createDeliveryAddress({
        customerCode,
        name,
        addressLines: ["1 ZZ Road"],
        city,
        region: "BC",
        phone: "604-555-0100",
      });
    const site = yield* address("ZZ Site", "Firsttown");
    const yard = yield* address("ZZ Yard", "Othertown");
    const made = yield* purchasing.enterBackToBackOrder({
      customerCode,
      supplierCode,
      ...(toAccount ? {} : { deliveryAddressId: site.id }),
      deliverTo,
      lines: [
        { specNo: spec.specNo, quantity: 250, sellPrice: 2, supplierPrice: 1, dueOn: DUE } as const,
      ],
    });
    const poNo = made.purchaseOrder.poNo;
    const orderNo = made.salesOrderNo;
    return {
      sql,
      purchasing,
      sales,
      customers,
      customerCode,
      site,
      yard,
      poNo,
      orderNo,
      send: purchasing.recordPurchaseOrderSent({ poNo, method: "phone" }),
      /** What the PO's page says, once the list is seen to say the same. */
      state: Effect.gen(function* () {
        const order = yield* purchasing.getPurchaseOrder({ poNo });
        const { rows } = yield* purchasing.pagePurchaseOrders({ supplierCode });
        expect(rows.find((po) => po.poNo === poNo)?.sendState).toBe(order.sendState);
        return [order.sendState, order.supplierHasAddress?.city ?? null];
      }),
      old: (which: Parameters<typeof purchasing.listPurchaseOrdersSentToOldAddress>[0]) =>
        purchasing
          .listPurchaseOrdersSentToOldAddress(which)
          .pipe(Effect.map((pos) => pos.map((po) => po.poNo))),
    };
  });

layer(testLayer(RpcHandlers), { timeout: 60_000 })("the address a PO was sent with", (it) => {
  it.effect("says so once its order moves, until it is sent again or moves back", () =>
    Effect.gen(function* () {
      const { purchasing, sales, site, yard, poNo, orderNo, send, state, old } = yield* bought();
      // Not sent: nobody has an address to be wrong.
      yield* sales.updateSalesOrder({ orderNo, deliveryAddressId: yard.id });
      expect(yield* old({ orderNos: [orderNo] })).toEqual([]);
      yield* sales.updateSalesOrder({ orderNo, deliveryAddressId: site.id });
      yield* send;
      expect(yield* state).toEqual(["sent", null]);

      yield* sales.updateSalesOrder({ orderNo, deliveryAddressId: yard.id });
      expect(yield* state).toEqual(["changed", "Firsttown"]);
      const moved = yield* purchasing.getPurchaseOrder({ poNo });
      expect(moved.supplierHasAddress).toMatchObject({ name: "ZZ Site", lines: ["1 ZZ Road"] });
      expect(moved.customerDeliveryAddress).toMatchObject({ name: "ZZ Yard", city: "Othertown" });
      expect(yield* old({ orderNos: [orderNo] })).toEqual([poNo]);
      // By where the PO goes now, not where the supplier has it.
      expect(yield* old({ deliveryAddressId: yard.id })).toEqual([poNo]);
      expect(yield* old({ deliveryAddressId: site.id })).toEqual([]);

      // Staff who may not see addresses get the names.
      const noContacts = new StaffUser({
        id: testUser.id,
        email: testUser.email,
        name: testUser.name,
        roles: ["purchasing"],
        permissions: permissionsFor(["purchasing"]).filter((p) => p !== "contacts.view"),
      });
      const named = yield* purchasing.getPurchaseOrder({ poNo }).pipe(as(noContacts));
      expect(named.supplierHasAddress).toMatchObject({ name: "ZZ Site", lines: [], city: "" });

      yield* sales.updateSalesOrder({ orderNo, deliveryAddressId: site.id });
      expect(yield* state).toEqual(["sent", null]);
      yield* sales.updateSalesOrder({ orderNo, deliveryAddressId: yard.id });
      yield* send;
      expect(yield* state).toEqual(["sent", null]);
      expect(yield* old({ orderNos: [orderNo] })).toEqual([]);
    }),
  );

  it.effect("says so when the address itself is edited, but not for its phone number", () =>
    Effect.gen(function* () {
      const { customers, customerCode, site, poNo, send, state, old } = yield* bought();
      yield* send;
      yield* customers.updateDeliveryAddress({ id: site.id, phone: "604-555-0199" });
      expect(yield* state).toEqual(["sent", null]);
      yield* customers.updateDeliveryAddress({ id: site.id, city: "Newtown" });
      expect(yield* state).toEqual(["changed", "Firsttown"]);
      expect(yield* old({ deliveryAddressId: site.id })).toEqual([poNo]);
      expect(yield* old({ customerCode })).toEqual([poNo]);
    }),
  );

  it.effect("says so when its line is given a ship-to of its own", () =>
    Effect.gen(function* () {
      const { sales, yard, poNo, orderNo, send, state, old } = yield* bought();
      yield* send;
      const [line] = (yield* sales.getSalesOrder({ orderNo })).lines;
      yield* sales.updateOrderLine({ lineId: line!.id, deliveryAddressId: yard.id });
      expect(yield* state).toEqual(["changed", "Firsttown"]);
      expect(yield* old({ orderNos: [orderNo] })).toEqual([poNo]);
    }),
  );

  it.effect("says so when it goes to the account's own address and that is edited", () =>
    Effect.gen(function* () {
      const { customers, customerCode, poNo, send, state, old } = yield* bought("customer", true);
      yield* send;
      yield* customers.updateCustomer({ code: customerCode, notes: "ZZ" });
      expect(yield* old({ customerCode })).toEqual([]);
      yield* customers.updateCustomer({ code: customerCode, city: "Newtown" });
      expect(yield* state).toEqual(["changed", "Hometown"]);
      expect(yield* old({ customerCode })).toEqual([poNo]);
    }),
  );

  it.effect("says nothing of a PO delivered to us, or of a send that kept no address", () =>
    Effect.gen(function* () {
      const ours = yield* bought("company");
      yield* ours.send;
      yield* ours.sales.updateSalesOrder({
        orderNo: ours.orderNo,
        deliveryAddressId: ours.yard.id,
      });
      expect(yield* ours.state).toEqual(["sent", null]);
      expect(yield* ours.old({ orderNos: [ours.orderNo] })).toEqual([]);

      const before = yield* bought();
      yield* before.send;
      yield* before.sql`
        UPDATE purchase_order_sends SET customer_delivery_address = NULL
        WHERE po_no = ${before.poNo}
      `;
      yield* before.sales.updateSalesOrder({
        orderNo: before.orderNo,
        deliveryAddressId: before.yard.id,
      });
      expect(yield* before.state).toEqual(["sent", null]);
      expect(yield* before.old({ orderNos: [before.orderNo] })).toEqual([]);
    }),
  );
});
