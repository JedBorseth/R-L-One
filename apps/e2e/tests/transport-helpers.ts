import { businessDaysFromToday } from "./dates.ts";
import type { Rpc } from "./fixtures.ts";
import { newJob, testCode } from "./print-helpers.ts";
import { customerNamed, orderItem, priceAndApprove } from "./records.ts";
import { shipLine } from "./shipping-helpers.ts";

/** A day of its own, far from any real one, so no other test's despatches land on it. */
export const testDate = () => {
  const year = 2040 + Math.floor(Math.random() * 50);
  const month = String(1 + Math.floor(Math.random() * 12)).padStart(2, "0");
  const day = String(1 + Math.floor(Math.random() * 28)).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

/** Trips start from the plant: puts it on the map if nobody has yet. */
export async function plantOnMap(rpc: Rpc) {
  const settings = await rpc.getTransportSettings();
  if (!settings.plantLocation) {
    await rpc.updateTransportSettings({ ...settings, plantLocation: { lat: 49.05, lng: -122.38 } });
  }
}

/** Where a customer is, when a test only needs it on the map. */
export const ON_MAP = { lat: 49.1, lng: -122.3 };

/** A trip of `truckCode` on `date` with these BOLs as its stops, in this order. Returns its number. */
export async function tripWith(
  rpc: Rpc,
  date: string,
  truckCode: string,
  ...bols: ReadonlyArray<{ despatchNo: number }>
) {
  const despatchNos = bols.map((bol) => bol.despatchNo);
  return (await rpc.createTrip({ tripDate: date, truckCode, despatchNos })).tripNo;
}

/** A made-up ZZ customer on the map, with one pallet shipped on our truck that day. */
export async function delivery(
  rpc: Rpc,
  date: string,
  /** Null for an address nobody has put on the map. */
  location: { lat: number; lng: number } | null,
  options: {
    readonly deliveryWindow?: string;
    readonly callAheadNote?: string;
    readonly phone?: string;
    /** A delivery address the goods go to in place of the account's own. */
    readonly site?: { readonly name: string; readonly [field: string]: unknown };
  } = {},
) {
  const { code, woNo, lineId } = await newJob(rpc);
  await rpc.updateCustomer({
    code,
    location,
    addressLines: ["1 ZZ Road"],
    city: "Testville",
    region: "BC",
    ...(options.phone ? { phone: options.phone } : {}),
  });
  await rpc.bookToStock({ woNo, quantity: 250, pallets: [{ quantity: 250 }] });
  const site = options.site
    ? await rpc.createDeliveryAddress({ customerCode: code, location, ...options.site })
    : null;
  const { despatchNo } = await shipLine(rpc, code, lineId, 250, {
    ...(site ? { deliveryAddressId: site.id } : {}),
    despatchDate: date,
    deliveryMethod: "own_truck",
    deliveryWindow: options.deliveryWindow ?? "any",
    ...(options.callAheadNote ? { callAhead: true, callAheadNote: options.callAheadNote } : {}),
    grossWeight: 400,
  });
  return { code, name: `ZZ Print ${code}`, despatchNo };
}

/** An order for 250 and the back-to-back PO for it, delivered straight to the customer unless said. */
export async function boughtForOrder(
  rpc: Rpc,
  {
    dueOn = businessDaysFromToday(20),
    requiredBy = businessDaysFromToday(15),
    deliverTo = "customer",
  }: { dueOn?: string; requiredBy?: string; deliverTo?: "customer" | "company" } = {},
) {
  const code = await customerNamed(rpc, "ZZ Direct");
  const supplierCode = testCode();
  await rpc.createSupplier({ code: supplierCode, name: `ZZ Supplier ${supplierCode}` });
  const { specNo } = await rpc.createSpec({
    customerCode: code,
    description: "ZZ mailer",
    // Bought, so nobody makes it: its order lines raise no job.
    boughtIn: true,
    boughtInType: "receive_to_stock",
  });
  await priceAndApprove(rpc, specNo, [{ quantity: 100, priceEach: 2 }]);
  // The finished part is made with the spec's first order.
  await orderItem(rpc, specNo, 100, { price: 2, dueIn: 20 });
  const order = await rpc.enterBackToBackOrder({
    customerCode: code,
    supplierCode,
    deliverTo,
    lines: [{ specNo, quantity: 250, sellPrice: 2, supplierPrice: 0.8, dueOn, requiredBy }],
  });
  return { code, supplierCode, orderNo: order.salesOrderNo, poNo: order.purchaseOrder.poNo };
}

/** A BOL set to our truck that day for goods a supplier takes straight to the customer. */
export async function dropShip(rpc: Rpc, date: string) {
  const { code } = await boughtForOrder(rpc);
  const [line] = await rpc.listDespatchableLines({ customerCode: code });
  if (!line) throw new Error("the drop-shipped line is not ready to ship");
  const { despatchNo } = await rpc.createDespatch({
    customerCode: code,
    despatchDate: date,
    deliveryMethod: "own_truck",
    supplierHasOrder: true,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 250, dropShip: true }],
  });
  return { code, dropShipNo: despatchNo };
}
