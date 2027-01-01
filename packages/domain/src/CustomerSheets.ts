import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  atMost,
  Code,
  InvalidState,
  IsoDate,
  NotFound,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";

/**
 * Sheets a customer sends in for us to work on (a labour-only order). They stay the customer's:
 * a receipt records them against the job, with no PO, no stock and no cost (docs/departures.md,
 * "A customer's own sheets are received against the job").
 */
export class CustomerSheetReceipt extends Schema.Class<CustomerSheetReceipt>(
  "CustomerSheetReceipt",
)({
  id: RowId,
  sheets: Schema.Int,
  description: Schema.String,
  /** The customer's packing slip or PO. */
  reference: Schema.String,
  locationCode: Schema.NullOr(Schema.String),
  receivedOn: IsoDate,
  createdByName: Schema.NullOr(Schema.String),
}) {}

export class JobCustomerSheets extends Schema.Class<JobCustomerSheets>("JobCustomerSheets")({
  woNo: Schema.Int,
  /**
   * The job's item names no board of ours, isn't bought in and isn't a kit: whatever sheets it
   * runs on come from the customer.
   */
  labourOnly: Schema.Boolean,
  /** Sheets in so far. */
  sheets: Schema.Int,
  receipts: Schema.Array(CustomerSheetReceipt),
}) {}

export const ReceiveCustomerSheetsInput = Schema.Struct({
  woNo: PositiveInt,
  sheets: PositiveInt.check(atMost("quantity")),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  reference: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  locationCode: Schema.optionalKey(Code),
  /** Defaults to today. */
  receivedOn: Schema.optionalKey(IsoDate),
});
export type ReceiveCustomerSheetsInput = typeof ReceiveCustomerSheetsInput.Type;

export class CustomerSheetRpcs extends RpcGroup.make(
  Rpc.make("jobCustomerSheets", {
    payload: { woNo: PositiveInt },
    success: JobCustomerSheets,
    error: NotFound,
  }),
  Rpc.make("receiveCustomerSheets", {
    payload: ReceiveCustomerSheetsInput,
    success: JobCustomerSheets,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /** Takes off a receipt entered by mistake. */
  Rpc.make("removeCustomerSheets", {
    payload: { id: RowId },
    success: JobCustomerSheets,
    error: NotFound,
  }),
).middleware(Authentication) {}
