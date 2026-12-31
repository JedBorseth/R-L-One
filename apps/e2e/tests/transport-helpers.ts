import type { APIRequestContext } from "@playwright/test";
import { newJob, rpc } from "./print-helpers.ts";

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
