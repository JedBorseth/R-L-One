import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, IsoDate, ValidationFailed } from "./Common.ts";

/**
 * The production reports: what was booked on the shop floor over a date range, worked out
 * from production bookings, the job routes they were booked against and the machine rates.
 *
 * - `productionReport` (OrderlineBOX Production Report, PCKp073): one line per day,
 *   operator, machine and job operation, with the quantities and hours booked.
 * - `productionEfficiency` (Production Efficiency, WIPp028): the same lines with the
 *   standard time the route allows next to the time booked, and each machine's available
 *   hours from the production calendar.
 * - `productionValuation` (Production Valuation, PCKp063): the standard labour and fixed
 *   overhead value of what was made, per machine and job.
 *
 * A booking's day is its business date (Vancouver). A correction counts on the day of the
 * booking it corrects, so a report for a past week stays right after a later correction.
 */

/** The longest range a production report covers. */
export const PRODUCTION_REPORT_MAX_DAYS = 366;

const ReportRange = {
  from: IsoDate,
  /** On or after `from`, at most `PRODUCTION_REPORT_MAX_DAYS` days after it. */
  to: IsoDate,
  /** One machine only. */
  machineCode: Schema.optionalKey(Schema.String),
};

export const ProductionReportInput = Schema.Struct(ReportRange);
export type ProductionReportInput = typeof ProductionReportInput.Type;

/** What was booked on one day by one operator against one operation of a job. */
export const ProductionReportLine = Schema.Struct({
  day: IsoDate,
  machineCode: Schema.String,
  machineDescription: Schema.String,
  costCentreCode: Schema.NullOr(Schema.String),
  /** Null when the booking named no operator. */
  operatorCode: Schema.NullOr(Schema.String),
  operatorName: Schema.NullOr(Schema.String),
  /** Hand work booked by crew: its size; the operator led it, and no hours were booked. */
  crewSize: Schema.NullOr(Schema.Int),
  woNo: Schema.Int,
  seq: Schema.Int,
  operationCode: Schema.NullOr(Schema.String),
  /** Null for a stock job. */
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
  /** The order's customer, or the part's for a stock job. */
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  /** The spec's customer reference. */
  customerRef: Schema.String,
  goodQty: Schema.Number,
  scrapQty: Schema.Number,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  /** Board area of the good quantity: blank size x good quantity, square feet. */
  areaSqFt: Schema.Number,
});
export type ProductionReportLine = typeof ProductionReportLine.Type;

export const ProductionEfficiencyInput = Schema.Struct({
  ...ReportRange,
  costCentreCode: Schema.optionalKey(Schema.String),
});
export type ProductionEfficiencyInput = typeof ProductionEfficiencyInput.Type;

/**
 * A report line with the standard time its route allows. Standard setup is the operation's
 * setup time, counted once: on the day and operator of the operation's first booking.
 * Standard run is the good quantity at the operation's run speed. Work booked by
 * crew has no hours to compare, so it is left out.
 */
export const EfficiencyLine = Schema.Struct({
  ...ProductionReportLine.fields,
  stdSetupHours: Schema.Number,
  stdRunHours: Schema.Number,
});
export type EfficiencyLine = typeof EfficiencyLine.Type;

/** A machine's capacity over the range, from the production calendar. */
export const MachineAvailability = Schema.Struct({
  machineCode: Schema.String,
  /** Working hours from `from` to `to`. */
  availableHours: Schema.Number,
  /** Working hours on each day the machine had bookings, by day. */
  days: Schema.Array(Schema.Struct({ day: IsoDate, hours: Schema.Number })),
});
export type MachineAvailability = typeof MachineAvailability.Type;

export const ProductionEfficiency = Schema.Struct({
  /** By machine, day and job. */
  lines: Schema.Array(EfficiencyLine),
  /** Every machine with a line. */
  machines: Schema.Array(MachineAvailability),
});
export type ProductionEfficiency = typeof ProductionEfficiency.Type;

export const ProductionValuationInput = Schema.Struct({
  ...ReportRange,
  /**
   * Value setup with the operation's full crew. Off, setup is one person's time, as
   * quoting costs it (docs/functional/01-sales-estimating.md, process costing).
   */
  fullCrewInSetup: Schema.optionalKey(Schema.Boolean),
});
export type ProductionValuationInput = typeof ProductionValuationInput.Type;

/** The standard value of what one machine made for one job over the range. */
export const ValuationLine = Schema.Struct({
  machineCode: Schema.String,
  machineDescription: Schema.String,
  woNo: Schema.Int,
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  customerRef: Schema.String,
  goodQty: Schema.Number,
  areaSqFt: Schema.Number,
  /** Standard machine hours: setup (once per operation) plus good quantity at run speed. */
  stdMachineHours: Schema.Number,
  /** Standard crew hours: setup x (crew or 1) plus run x crew (the crew booked, if any). */
  stdLabourHours: Schema.Number,
  /** Crew hours at the machine's labour rate. */
  labourValue: Schema.Number,
  /** Machine hours at the machine's fixed overhead rate. */
  fixedOverheadValue: Schema.Number,
});
export type ValuationLine = typeof ValuationLine.Type;

export class ProductionReportRpcs extends RpcGroup.make(
  Rpc.make("productionReport", {
    payload: ProductionReportInput,
    success: Schema.Array(ProductionReportLine),
    error: ValidationFailed,
  }),
  Rpc.make("productionEfficiency", {
    payload: ProductionEfficiencyInput,
    success: ProductionEfficiency,
    error: ValidationFailed,
  }),
  Rpc.make("productionValuation", {
    payload: ProductionValuationInput,
    success: Schema.Array(ValuationLine),
    error: ValidationFailed,
  }),
).middleware(Authentication) {}
