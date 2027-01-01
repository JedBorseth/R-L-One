import type { APIRequestContext } from "@playwright/test";
import { businessDaysFromToday } from "./dates.ts";
import { newJob, rpc, testCode } from "./print-helpers.ts";

/** A day of its own, far from any real one, so no other test's despatches land on it. */
export const testDate = () => {
  const year = 2040 + Math.floor(Math.random() * 50);
  const month = String(1 + Math.floor(Math.random() * 12)).padStart(2, "0");
  const day = String(1 + Math.floor(Math.random() * 28)).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

/** A made-up ZZ customer on the map, with one pallet shipped on our truck that day. */
export async function delivery(
  request: APIRequestContext,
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
  const { code, woNo } = await newJob(request);
  await rpc(request, "updateCustomer", {
    code,
    location,
    addressLines: ["1 ZZ Road"],
    city: "Testville",
    region: "BC",
    ...(options.phone ? { phone: options.phone } : {}),
  });
  await rpc(request, "bookToStock", { woNo, quantity: 250, pallets: [{ quantity: 250 }] });
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the job's order line is not ready to ship");
  const site = options.site
    ? await rpc<{ id: number }>(request, "createDeliveryAddress", {
        customerCode: code,
        location,
        ...options.site,
      })
    : null;
  const despatch = await rpc<{ despatchNo: number }>(request, "createDespatch", {
    customerCode: code,
    ...(site ? { deliveryAddressId: site.id } : {}),
    despatchDate: date,
    deliveryMethod: "own_truck",
    deliveryWindow: options.deliveryWindow ?? "any",
    ...(options.callAheadNote ? { callAhead: true, callAheadNote: options.callAheadNote } : {}),
    grossWeight: 400,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 250 }],
  });
  return { code, name: `ZZ Print ${code}`, despatchNo: despatch.despatchNo };
}

/** An order for 250 and the back-to-back PO for it, delivered straight to the customer unless said. */
export async function boughtForOrder(
  request: APIRequestContext,
  {
    dueOn = businessDaysFromToday(20),
    requiredBy = businessDaysFromToday(15),
    deliverTo = "customer",
  }: { dueOn?: string; requiredBy?: string; deliverTo?: "customer" | "company" } = {},
) {
  const code = testCode();
  const supplierCode = testCode();
  await rpc(request, "createCustomer", { code, name: `ZZ Direct ${code}` });
  await rpc(request, "createSupplier", { code: supplierCode, name: `ZZ Supplier ${supplierCode}` });
  const spec = await rpc<{ specNo: string }>(request, "createSpec", {
    customerCode: code,
    description: "ZZ mailer",
    // Bought, so nobody makes it: its order lines raise no job.
    boughtIn: true,
    boughtInType: "receive_to_stock",
  });
  await rpc(request, "setSpecQtyBreaks", {
    specNo: spec.specNo,
    breaks: [{ quantity: 100, priceEach: 2 }],
  });
  await rpc(request, "setSpecStatus", { specNo: spec.specNo, status: "approved" });
  // The finished part is made with the spec's first order.
  await rpc(request, "createOrderFromSpec", {
    specNo: spec.specNo,
    quantity: 100,
    price: 2,
    dueOn: businessDaysFromToday(20),
  });
  const order = await rpc<{ salesOrderNo: number; purchaseOrder: { poNo: number } }>(
    request,
    "enterBackToBackOrder",
    {
      customerCode: code,
      supplierCode,
      deliverTo,
      lines: [
        {
          specNo: spec.specNo,
          quantity: 250,
          sellPrice: 2,
          supplierPrice: 0.8,
          dueOn,
          requiredBy,
        },
      ],
    },
  );
  return {
    code,
    supplierCode,
    orderNo: order.salesOrderNo,
    poNo: order.purchaseOrder.poNo,
  };
}

/** A BOL set to our truck that day for goods a supplier takes straight to the customer. */
export async function dropShip(request: APIRequestContext, date: string) {
  const { code } = await boughtForOrder(request);
  const [line] = await rpc<ReadonlyArray<{ salesOrderLineId: number }>>(
    request,
    "listDespatchableLines",
    { customerCode: code },
  );
  if (!line) throw new Error("the drop-shipped line is not ready to ship");
  const { despatchNo } = await rpc<{ despatchNo: number }>(request, "createDespatch", {
    customerCode: code,
    despatchDate: date,
    deliveryMethod: "own_truck",
    supplierHasOrder: true,
    lines: [{ salesOrderLineId: line.salesOrderLineId, quantity: 250, dropShip: true }],
  });
  return { code, dropShipNo: despatchNo };
}
