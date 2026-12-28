import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, InvalidState, IsoDate, NotFound, RowId, UnknownReference } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { PurchaseOrderType } from "./Purchasing.ts";

/**
 * Expected deliveries (Trello card gzqTGmMy): every PO line still to come, by the day the
 * office expects it, so the office can plan and the forklift drivers know roughly when sheets
 * are coming, what size and how many. The ETA is kept apart from the line's due date, which is
 * locked once the PO is sent, so the gap shows how late suppliers run.
 *
 * Help page: skills/rl-one/help/purchasing-stock/expected-deliveries.md.
 */

/**
 * What a line brings in, for the screen's filter: board sheets (shown by default), chipboard
 * rolls, bought-in boxes (stocked-product and back-to-back POs), dies and plates, and
 * everything else (ink, sundries, outwork coming back).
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

/** Morning or afternoon; null on a delivery means any time that day. */
export const EtaPart = Schema.Literals(["am", "pm"]);
export type EtaPart = typeof EtaPart.Type;

/**
 * Where a delivery stands: the supplier hasn't confirmed the ETA, has confirmed it, the ETA has
 * passed with goods still to come (late), or some of the line is already in (part received).
 */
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

/** Where the forklift puts it: the staging area, or straight to a machine. */
export const UnloadSpot = Schema.Literals(["staging", "machine"]);
export type UnloadSpot = typeof UnloadSpot.Type;

/** A short note on a change of ETA. */
export const EtaNote = Schema.String.pipe(Schema.check(Schema.isMaxLength(200)));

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
  /** Board sheets: the sheet's width and length, sixteenths of an inch. */
  width16ths: Schema.NullOr(Schema.Int),
  length16ths: Schema.NullOr(Schema.Int),
  /** Board and rolls: the grade. */
  boardGrade: Schema.NullOr(Schema.String),
  /** Still to come. */
  outstandingQty: Schema.Number,
  unitCode: Schema.String,
  /**
   * Pallets still to come: as the office entered them (`palletsSet`), else estimated (the
   * item's pallet quantity, or the flute's sheets per stack for board); null when unknown.
   */
  pallets: Schema.NullOr(Schema.Int),
  palletsSet: Schema.Boolean,
  /** The PO line's due date: locked once the PO is sent. */
  dueOn: Schema.NullOr(IsoDate),
  /**
   * When it is expected: the ETA the office set, else the day of the collection trip that
   * fetches it (our pickups), else the due date. Null when there is none of these.
   */
  etaOn: Schema.NullOr(IsoDate),
  etaPart: Schema.NullOr(EtaPart),
  /** The office has set an ETA (else it is the trip day or due date). */
  etaSet: Schema.Boolean,
  confirmed: Schema.Boolean,
  status: ExpectedDeliveryStatus,
  /** Days the ETA is after the due date (negative when early); null without both. */
  daysLate: Schema.NullOr(Schema.Int),
  /** We fetch it ourselves: it is on a collection trip still to collect it. */
  ourPickup: Schema.Boolean,
  collectionTripNo: Schema.NullOr(Schema.Int),
  /** The customer and job it is bought for, when it is for one. */
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  worksOrderNo: Schema.NullOr(Schema.Int),
  specNo: Schema.NullOr(ItemNo),
  /**
   * Board sheets: the item and the code it went to the supplier with, as on the PO line
   * (`PurchaseOrderLine.itemNo`, `sentItemCode`); `poLineItemCode` gives the code after the PO
   * number on the load tag.
   */
  itemNo: Schema.NullOr(Schema.String),
  sentItemCode: Schema.NullOr(Schema.String),
  /** The first day the job's work still to do is planned to run; null when not planned. */
  jobRunOn: Schema.NullOr(IsoDate),
  /** The machine of the job's first step still to do, a hint for where to unload. */
  jobMachineCode: Schema.NullOr(Schema.String),
  /** The ETA is after the day the job is planned to run. */
  afterJobRun: Schema.Boolean,
  unloadSpot: Schema.NullOr(UnloadSpot),
  unloadMachineCode: Schema.NullOr(Schema.String),
  /** The last change of ETA: its note, when and by whom; null before any. */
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
export type ExpectedDeliveryChange = typeof ExpectedDeliveryChange.Type;

/** At most this many lines come back. */
export const EXPECTED_DELIVERIES_LIMIT = 2000;

export const ListExpectedDeliveriesPayload = Schema.Struct({
  /** Omitted: every kind. */
  kinds: Schema.optionalKey(Schema.Array(DeliveryKind)),
  supplierCode: Schema.optionalKey(AccountCode),
  /**
   * Expected on or before this day; late lines and lines with no date always come. Omitted:
   * everything still to come.
   */
  to: Schema.optionalKey(IsoDate),
});
export type ListExpectedDeliveriesPayload = typeof ListExpectedDeliveriesPayload.Type;

const LineIds = Schema.Array(RowId).pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(200)),
);

export class ExpectedDeliveryRpcs extends RpcGroup.make(
  Rpc.make("listExpectedDeliveries", {
    payload: ListExpectedDeliveriesPayload,
    success: Schema.Array(ExpectedDelivery),
  }),
  /**
   * Sets the ETA of one or more lines still to come, recording each change with who made it,
   * when and the note. `confirmed` omitted keeps each line's confirmation. Refused for a line
   * that is no longer open or part received.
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
  /**
   * Where a line is unloaded and the pallets coming, as the office knows them. `pallets` null
   * goes back to the estimate. Fields left out stay as they are.
   */
  Rpc.make("setExpectedDeliveryDetails", {
    payload: {
      poLineId: RowId,
      unloadSpot: Schema.optionalKey(Schema.NullOr(UnloadSpot)),
      unloadMachineCode: Schema.optionalKey(Schema.NullOr(Schema.String)),
      pallets: Schema.optionalKey(
        Schema.NullOr(
          Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 999 }))),
        ),
      ),
    },
    success: ExpectedDelivery,
    error: Schema.Union([NotFound, InvalidState, UnknownReference]),
  }),
  /** Every change of a line's ETA, newest first. */
  Rpc.make("listExpectedDeliveryChanges", {
    payload: { poLineId: RowId },
    success: Schema.Array(ExpectedDeliveryChange),
  }),
).middleware(Authentication) {}
