import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { addDays, weekday } from "../src/production/Calendar.ts";
import { intoStock, newItem, salesOrder, shipLines } from "./records.ts";
import { type Columns, fixtures, orderEntry, rpc, zz } from "./support.ts";

/** What tests of trips, deliveries and collections need on file first, as `records.ts` is for the rest. */

const between = (from: number, to: number) => from + Math.floor(Math.random() * (to - from + 1));
const usedDates = new Set<string>();

/**
 * A date no other test has, so boards don't mix: from 2040 on, where nothing else is, unless given
 * other years.
 */
export const testDate = (from = 2040, to = 2089): IsoDate => {
  const date = addDays(`${between(from, to)}-01-01`, between(0, 360));
  if (usedDates.has(date)) return testDate(from, to);
  usedDates.add(date);
  return date;
};

/** Such a date that is a Monday (1), a Wednesday (3) and so on. */
export const testWeekday = (day: number) => {
  const date = testDate();
  return addDays(date, (day + 7 - weekday(date)) % 7);
};

/** Where trips leave from, in tests that set it. */
export const PLANT = { lat: 49.05, lng: -122.3 };

/** A customer with an item, at 1 ZZ Road in Testville: on the map at `location`, or not on it. */
export const customerAt = (
  location: { readonly lat: number; readonly lng: number } | null,
  columns: Columns = {},
) =>
  newItem({
    taxPct: 13,
    customer: {
      latitude: location?.lat,
      longitude: location?.lng,
      addressLines: ["1 ZZ Road"],
      city: "Testville",
      ...columns,
    },
  });

interface Receiver {
  readonly customerCode: string;
  readonly partId: number;
}

/** Puts `count` pallets of 10 of a part into stock; gives them as a shipment names them. */
export const palletsOfTen = (partId: number, count: number) =>
  intoStock(partId, 10).pipe(
    Effect.map((palletId) => ({ palletId, quantity: 10 })),
    Effect.replicateEffect(count),
  );

type Despatch = Parameters<typeof shipLines>[2];

/** Ships `count` pallets of 10 for an order line on `date`, on our own truck; gives the BOL's number. */
export const shipPalletsOf = (
  { customerCode, partId }: Receiver,
  lineId: number,
  date: IsoDate,
  count: number,
  more: Despatch = {},
) =>
  Effect.gen(function* () {
    const pallets = yield* palletsOfTen(partId, count);
    const bol = { despatchDate: date, deliveryMethod: "own_truck", ...more } as const;
    const line = [lineId, count * 10, { pallets }] as const;
    return (yield* shipLines(customerCode, [line], bol)).despatchNo;
  });

/** Ships `pallets` pallets of 10 (one) of a new order on `date`, on our own truck; gives the BOL's number. */
export const shipPallets = (
  to: Receiver,
  date: IsoDate,
  { pallets = 1, ...more }: Despatch & { readonly pallets?: number } = {},
) =>
  Effect.gen(function* () {
    const line = { partId: to.partId, quantity: pallets * 10 };
    const { lineId } = yield* salesOrder(to.customerCode, [line], { createdBy: yield* orderEntry });
    return yield* shipPalletsOf(to, lineId, date, pallets, more);
  });

/** A truck for 10 pallets and 5,000 lb unless it says otherwise, with its usual driver. */
export const newTruck = (more: Partial<Parameters<typeof rpc.saveTruck>[0]> = {}) =>
  Effect.gen(function* () {
    const usualDriverCode =
      more.usualDriverCode ?? (yield* rpc.saveDriver({ code: zz("D"), name: "ZZ Driver" })).code;
    const truck = { code: zz("T"), name: "ZZ Truck", floorSpots: 10, maxWeightLb: 5000 };
    return yield* rpc.saveTruck({ ...truck, ...more, usualDriverCode });
  });

/** A trip of a truck on a day, with these BOLs on it. */
export const newTrip = (
  tripDate: IsoDate,
  truck: { readonly code: string },
  despatchNos: ReadonlyArray<number> = [],
  more: Partial<Parameters<typeof rpc.createTrip>[0]> = {},
) => rpc.createTrip({ tripDate, truckCode: truck.code, despatchNos, ...more });

/** A trip of a truck on a day to collect these purchase order lines. */
export const newCollectionTrip = (
  tripDate: IsoDate,
  truck: { readonly code: string },
  poLineIds: ReadonlyArray<number> = [],
  more: Partial<Parameters<typeof rpc.createCollectionTrip>[0]> = {},
) => rpc.createCollectionTrip({ tripDate, truckCode: truck.code, poLineIds, ...more });

interface Stop {
  readonly tripNo: number;
  readonly despatchNo: number;
}

/** What a receipt's photo starts with, and a little more. */
export const RECEIPT = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

const attempt = () => ({ location: null, capturedAt: new Date(), idempotencyKey: zz("K") });

type Signed = Parameters<typeof rpc.recordDelivery>[0];

/** What a phone sends of a stop that was delivered and signed for, unless `more` says otherwise. */
export const signedFor = ({ tripNo, despatchNo }: Stop, more: Partial<Signed> = {}): Signed => ({
  ...attempt(),
  tripNo,
  despatchNo,
  outcome: "delivered",
  receiverName: "ZZ Receiver",
  note: "",
  receipt: RECEIPT,
  ...more,
});

/** What a phone sends of a stop that could not be delivered. */
export const notDelivered = (
  { tripNo, despatchNo }: Stop,
  more: Partial<Parameters<typeof rpc.recordNotDelivered>[0]> = {},
) => ({ ...attempt(), tripNo, despatchNo, reason: "ZZ customer closed", ...more });

/** A sundry PO with `count` lines of 10 due on a day, from a new supplier unless given one; `id` is its first line. */
export const goodsToCollect = (count: number, dueOn: IsoDate, from?: string) =>
  Effect.gen(function* () {
    const supplierCode = from ?? (yield* fixtures.supplier());
    const lines = Array.from({ length: count }, (_, i) => ({
      description: `ZZ goods ${i + 1}`,
      quantity: 10,
      price: 1,
      dueOn,
    }));
    const po = yield* rpc.createPurchaseOrder({ type: "sundry", supplierCode, lines });
    const ids = po.lines.map((line) => line.id);
    return { supplierCode, poNo: po.poNo, ids, id: ids[0]! };
  });

/** What the office records of a BOL no trip carries, as its payload: all good unless `more` says otherwise. */
export const handedOver = (
  despatchNo: number,
  more: Partial<Parameters<typeof rpc.recordDeliveryWithoutTrip>[0]> = {},
) => ({
  despatchNo,
  outcome: "delivered" as const,
  receiverName: "ZZ Receiver",
  note: "",
  capturedAt: new Date(),
  idempotencyKey: `zz-office-${despatchNo}`,
  ...more,
});
