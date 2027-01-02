import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, InvalidState, IsoDate, NotFound, RowId, UnknownReference } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { PurchaseOrderType } from "./Purchasing.ts";

/**
 * Expected deliveries (Trello card gzqTGmMy; help:
 * skills/rl-one/help/purchasing-stock/expected-deliveries.md): every PO line still to come, by the
 * day the office expects it. The ETA is kept apart from the line's due date, which is locked once
 * the PO is sent, so the gap shows how late suppliers run.
 */

/**
 * `boxes` are on stocked-product and back-to-back POs; `other` is ink, sundries, outwork coming
 * back.
 */
export const DeliveryKind = Schema.Literals(["sheets", "rolls", "boxes", "tooling", "other"]);
export type DeliveryKind = typeof DeliveryKind.Type;

export const DELIVERY_KIND_LABELS: Record<DeliveryKind, string> = {
  sheets: "Sheets",
  rolls: "Rolls",
  boxes: "Bought-in boxes",
  tooling: "Dies and plates",
  other: "Ink and other",
};

/** Null on a delivery means any time that day. */
export const EtaPart = Schema.Literals(["am", "pm"]);
export type EtaPart = typeof EtaPart.Type;

/** `confirmed` is by the supplier; `late` has passed its ETA with goods still to come. */
export const ExpectedDeliveryStatus = Schema.Literals([
  "not_confirmed",
  "confirmed",
  "late",
  "part_received",
]);
export type ExpectedDeliveryStatus = typeof ExpectedDeliveryStatus.Type;

export const EXPECTED_DELIVERY_STATUS_LABELS: Record<ExpectedDeliveryStatus, string> = {
  not_confirmed: "Not confirmed",
  confirmed: "Confirmed",
  late: "Late",
  part_received: "Part received",
};

/** Where the forklift puts it. */
export const UnloadSpot = Schema.Literals(["staging", "machine"]);
export type UnloadSpot = typeof UnloadSpot.Type;

export const EtaNote = Schema.String.check(Schema.isMaxLength(200));

export const ExpectedDelivery = Schema.Struct({
  poLineId: RowId,
  poNo: RowId,
  lineNo: RowId,
  poType: PurchaseOrderType,
  kind: DeliveryKind,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  /** Of board sheets. */
  width16ths: Schema.NullOr(Schema.Int),
  length16ths: Schema.NullOr(Schema.Int),
  boardGrade: Schema.NullOr(Schema.String),
  outstandingQty: Schema.Number,
  unitCode: Schema.String,
  /**
   * Still to come: as the office entered them (`palletsSet`), else estimated (the item's pallet
   * quantity, or the flute's sheets per stack for board).
   */
  pallets: Schema.NullOr(Schema.Int),
  palletsSet: Schema.Boolean,
  /** Locked once the PO is sent. */
  dueOn: Schema.NullOr(IsoDate),
  /**
   * The ETA the office set (`etaSet`), else the day of the collection trip that fetches it, else
   * the due date.
   */
  etaOn: Schema.NullOr(IsoDate),
  etaPart: Schema.NullOr(EtaPart),
  etaSet: Schema.Boolean,
  confirmed: Schema.Boolean,
  status: ExpectedDeliveryStatus,
  /** Negative when early; null without both dates. */
  daysLate: Schema.NullOr(Schema.Int),
  /** It is on a collection trip still to collect it. */
  ourPickup: Schema.Boolean,
  collectionTripNo: Schema.NullOr(Schema.Int),
  /** It is bought for, when it is for one. */
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  worksOrderNo: Schema.NullOr(Schema.Int),
  specNo: Schema.NullOr(ItemNo),
  /**
   * Board sheets: as on the PO line; `poLineItemCode` gives the code after the PO number on the
   * load tag.
   */
  itemNo: Schema.NullOr(Schema.String),
  sentItemCode: Schema.NullOr(Schema.String),
  /** The first day its work still to do is planned to run. */
  jobRunOn: Schema.NullOr(IsoDate),
  /** Of the job's first step still to do, a hint for where to unload. */
  jobMachineCode: Schema.NullOr(Schema.String),
  afterJobRun: Schema.Boolean,
  unloadSpot: Schema.NullOr(UnloadSpot),
  unloadMachineCode: Schema.NullOr(Schema.String),
  /** Of the last change of ETA. */
  lastNote: Schema.String,
  changedAt: Schema.NullOr(Schema.Date),
  changedByName: Schema.NullOr(Schema.String),
  changeCount: Schema.Int,
});
export type ExpectedDelivery = typeof ExpectedDelivery.Type;

export const ExpectedDeliveryChange = Schema.Struct({
  id: RowId,
  fromOn: Schema.NullOr(IsoDate),
  fromPart: Schema.NullOr(EtaPart),
  toOn: IsoDate,
  toPart: Schema.NullOr(EtaPart),
  confirmed: Schema.Boolean,
  note: Schema.String,
  changedAt: Schema.Date,
  changedByName: Schema.NullOr(Schema.String),
});

/** In one answer. */
export const EXPECTED_DELIVERIES_LIMIT = 2000;

export const ListExpectedDeliveriesPayload = Schema.Struct({
  /** Omitted: every kind. */
  kinds: Schema.optionalKey(Schema.Array(DeliveryKind)),
  supplierCode: Schema.optionalKey(AccountCode),
  /** Late lines and lines with no date always come. Omitted: everything still to come. */
  to: Schema.optionalKey(IsoDate),
});
export type ListExpectedDeliveriesPayload = typeof ListExpectedDeliveriesPayload.Type;

const LineIds = Schema.Array(RowId).check(Schema.isMinLength(1)).check(Schema.isMaxLength(200));

export class ExpectedDeliveryRpcs extends RpcGroup.make(
  Rpc.make("listExpectedDeliveries", {
    payload: ListExpectedDeliveriesPayload,
    success: Schema.Array(ExpectedDelivery),
  }),
  /**
   * `confirmed` omitted keeps each line's confirmation. Refused for a line that is no longer open
   * or part received.
   */
  Rpc.make("setExpectedDeliveryEta", {
    payload: {
      poLineIds: LineIds,
      etaOn: IsoDate,
      etaPart: Schema.NullOr(EtaPart),
      confirmed: Schema.optionalKey(Schema.Boolean),
      note: EtaNote,
    },
    success: Schema.Array(ExpectedDelivery),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** `pallets` null goes back to the estimate. Fields left out stay as they are. */
  Rpc.make("setExpectedDeliveryDetails", {
    payload: {
      poLineId: RowId,
      unloadSpot: Schema.optionalKey(Schema.NullOr(UnloadSpot)),
      unloadMachineCode: Schema.optionalKey(Schema.NullOr(Schema.String)),
      pallets: Schema.optionalKey(
        Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999 }))),
      ),
    },
    success: ExpectedDelivery,
    error: Schema.Union([NotFound, InvalidState, UnknownReference]),
  }),
  /** Newest first. */
  Rpc.make("listExpectedDeliveryChanges", {
    payload: { poLineId: RowId },
    success: Schema.Array(ExpectedDeliveryChange),
  }),
).middleware(Authentication) {}
