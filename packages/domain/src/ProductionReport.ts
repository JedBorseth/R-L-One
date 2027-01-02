import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, FollowFilters, IsoDate, ValidationFailed } from "./Common.ts";
import { WorksOrderStatus } from "./Production.ts";

/**
 * From production bookings, the job routes they were booked against and the machine rates:
 * `productionReport` is OrderlineBOX's Production Report (PCKp073), `productionEfficiency` its
 * Production Efficiency (WIPp028), `productionValuation` its Production Valuation (PCKp063) and
 * `jobProfit` its Gross Profit Analysis (PCKp035). It has none of the others; downtime, waste and
 * OEE follow the reference app rl-erp (docs/departures.md, "Downtime, waste and OEE"). A booking's
 * day is its business date (Vancouver). A correction counts on the day of the booking it corrects,
 * so a report for a past week stays right after a later correction.
 */

export const PRODUCTION_REPORT_MAX_DAYS = 366;

const DateRange = {
  from: IsoDate,
  /** On or after `from`, at most `PRODUCTION_REPORT_MAX_DAYS` days after it. */
  to: IsoDate,
};

const ReportRange = {
  ...DateRange,
  machineCode: Schema.optionalKey(Schema.String),
};

export const ProductionReportInput = Schema.Struct(ReportRange);
export type ProductionReportInput = typeof ProductionReportInput.Type;

/** By one operator, against one operation of a job. */
export const ProductionReportLine = Schema.Struct({
  day: IsoDate,
  machineCode: Schema.String,
  machineDescription: Schema.String,
  costCentreCode: Schema.NullOr(Schema.String),
  /** When the booking named none. */
  operatorCode: Schema.NullOr(Schema.String),
  operatorName: Schema.NullOr(Schema.String),
  /** As said on the tablet; the hours are the operator's. */
  helperNames: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Hand work booked by crew; the operator led it, and no hours were booked. */
  crewSize: Schema.NullOr(Schema.Int),
  woNo: Schema.Int,
  seq: Schema.Int,
  operationCode: Schema.NullOr(Schema.String),
  /** Null for a stock job. */
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
  /** The order's, or the part's for a stock job. */
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  /** The spec's. */
  customerRef: Schema.String,
  goodQty: Schema.Number,
  scrapQty: Schema.Number,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  /** Of the good quantity: every blank in a box counts. */
  areaSqFt: Schema.Number,
});
export type ProductionReportLine = typeof ProductionReportLine.Type;

export const ProductionEfficiencyInput = Schema.Struct({
  ...ReportRange,
  costCentreCode: Schema.optionalKey(Schema.String),
});
export type ProductionEfficiencyInput = typeof ProductionEfficiencyInput.Type;

/**
 * Standard setup is counted once: on the day and operator of the operation's first booking.
 * Standard run is the good quantity at the operation's run speed. Work booked by crew has no hours
 * to compare, so it is left out.
 */
export const EfficiencyLine = Schema.Struct({
  ...ProductionReportLine.fields,
  stdSetupHours: Schema.Number,
  stdRunHours: Schema.Number,
});
export type EfficiencyLine = typeof EfficiencyLine.Type;

type StandardAndActual = Pick<
  EfficiencyLine,
  | "machineCode"
  | "woNo"
  | "seq"
  | "goodQty"
  | "setupHours"
  | "runHours"
  | "stdSetupHours"
  | "stdRunHours"
>;

/** There is no standard to set its time against. */
export const hasNoSpeed = (line: StandardAndActual) => line.goodQty > 0 && line.stdRunHours === 0;

/**
 * Standard time over time booked (setup and run) of the job steps that have both: the one
 * efficiency figure, on the report and the dashboard. A step counted without its time (booked by
 * the office, or on other dates) would lend its standard hours to the other jobs' time, and one
 * with no run speed its time to their standard, so each is left out whole.
 */
export const efficiencyOf = (lines: ReadonlyArray<StandardAndActual>) => {
  const steps = new Map<string, Array<StandardAndActual>>();
  for (const line of lines) {
    const key = `${line.machineCode}/${line.woNo}/${line.seq}`;
    const step = steps.get(key);
    if (step) step.push(line);
    else steps.set(key, [line]);
  }
  let measured = 0;
  let standardHours = 0;
  let actualHours = 0;
  for (const step of steps.values()) {
    const actual = step.reduce((sum, l) => sum + l.setupHours + l.runHours, 0);
    if (actual <= 0 || step.some(hasNoSpeed)) continue;
    measured += 1;
    actualHours += actual;
    standardHours += step.reduce((sum, l) => sum + l.stdSetupHours + l.stdRunHours, 0);
  }
  return {
    steps: measured,
    standardHours,
    actualHours,
    /** To a tenth of a percent; null when no step has both. */
    rate: actualHours > 0 ? Math.round((standardHours / actualHours) * 1000) / 1000 : null,
  };
};

export const MachineAvailability = Schema.Struct({
  machineCode: Schema.String,
  /** From the production calendar, over the range. */
  availableHours: Schema.Number,
  /** Of each day the machine had bookings. */
  days: Schema.Array(Schema.Struct({ day: IsoDate, hours: Schema.Number })),
});
export type MachineAvailability = typeof MachineAvailability.Type;

export const ProductionEfficiency = Schema.Struct({
  /** By machine, day and job. */
  lines: Schema.Array(EfficiencyLine),
  machines: Schema.Array(MachineAvailability),
});
export type ProductionEfficiency = typeof ProductionEfficiency.Type;

export const ProductionValuationInput = Schema.Struct({
  ...ReportRange,
  /**
   * Value setup with the operation's full crew. Off, setup is one person's time, as quoting costs
   * it (docs/functional/01-sales-estimating.md, process costing).
   */
  fullCrewInSetup: Schema.optionalKey(Schema.Boolean),
});
export type ProductionValuationInput = typeof ProductionValuationInput.Type;

/** What one machine made for one job over the range. */
export const ValuationLine = Schema.Struct({
  machineCode: Schema.String,
  machineDescription: Schema.String,
  woNo: Schema.Int,
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  customerRef: Schema.String,
  goodQty: Schema.Number,
  areaSqFt: Schema.Number,
  /** Setup (once per operation) plus good quantity at run speed. */
  stdMachineHours: Schema.Number,
  /** Setup × (crew or 1) plus run × crew (the crew booked, if any). */
  stdLabourHours: Schema.Number,
  /** At the machine's labour rate. */
  labourValue: Schema.Number,
  /** Machine hours at the machine's fixed overhead rate. */
  fixedOverheadValue: Schema.Number,
  /** Its labour is at $0.00 whatever was worked. */
  noLabourRate: Schema.Boolean,
});
export type ValuationLine = typeof ValuationLine.Type;

/** One day, operator, operation and reason. */
const ReasonLineFields = {
  day: IsoDate,
  machineCode: Schema.String,
  machineDescription: Schema.String,
  /** The booking's; null when none was given. */
  reasonCode: Schema.NullOr(Schema.String),
  reasonDescription: Schema.NullOr(Schema.String),
  operatorCode: Schema.NullOr(Schema.String),
  operatorName: Schema.NullOr(Schema.String),
  woNo: Schema.Int,
  seq: Schema.Int,
  operationCode: Schema.NullOr(Schema.String),
  /** Empty for a stock job or an order without one. */
  customerPo: Schema.String,
  partNo: Schema.String,
};

export const DowntimeLine = Schema.Struct({
  ...ReasonLineFields,
  downHours: Schema.Number,
  /** Bookings with down time (a booking and its corrections count once). */
  stops: Schema.Int,
  /**
   * At the machine's standard rates: the operation's crew at the labour rate plus the fixed
   * overhead rate. Null for staff without `costs.view`.
   */
  downCost: Schema.NullOr(Schema.Number),
  /** The cost leaves the crew out. */
  noLabourRate: Schema.Boolean,
});
export type DowntimeLine = typeof DowntimeLine.Type;

export const WasteLine = Schema.Struct({
  ...ReasonLineFields,
  scrapQty: Schema.Number,
  /** Every blank in a box counts. */
  scrapAreaSqFt: Schema.Number,
});
export type WasteLine = typeof WasteLine.Type;

/** For scrap rates. */
export const MachineOutput = Schema.Struct({
  machineCode: Schema.String,
  machineDescription: Schema.String,
  goodQty: Schema.Number,
  scrapQty: Schema.Number,
});
export type MachineOutput = typeof MachineOutput.Type;

export const ProductionWaste = Schema.Struct({
  /** By day, machine and job. */
  lines: Schema.Array(WasteLine),
  /** Every one with a booking in the range, scrap or not. */
  machines: Schema.Array(MachineOutput),
});
export type ProductionWaste = typeof ProductionWaste.Type;

/**
 * As rl-erp defines it (docs/departures.md, "Downtime, waste and OEE"). Work booked by crew has no
 * hours, so it is left out.
 */
export const MachineOee = Schema.Struct({
  machineCode: Schema.String,
  machineDescription: Schema.String,
  /** Catch-up days only when the machine ran. */
  availableHours: Schema.Number,
  /** With setup, run or down hours booked. */
  daysWorked: Schema.Int,
  /**
   * The working calendar's on each day worked (the hours booked, on a day the calendar has closed),
   * and never less than the hours booked.
   */
  plannedHours: Schema.Number,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  goodQty: Schema.Number,
  scrapQty: Schema.Number,
  /** Good plus scrap at each operation's run speed; operations without a speed left out. */
  standardRunHours: Schema.Number,
  /** (Planned - down) / planned; null with nothing planned. */
  availability: Schema.NullOr(Schema.Number),
  /** Standard run hours / run hours booked on operations with a speed; null without either. */
  performance: Schema.NullOr(Schema.Number),
  /** Good / (good + scrap); null with nothing made. */
  quality: Schema.NullOr(Schema.Number),
  /** Availability × performance (at most 1) × quality; null when any of them is. */
  oee: Schema.NullOr(Schema.Number),
});
export type MachineOee = typeof MachineOee.Type;

/**
 * Jobs completed in the range that were sold on an order (docs/departures.md, "Job margin and gross
 * profit by job").
 */
export const JobProfitInput = Schema.Struct({
  ...DateRange,
  customerCode: Schema.optionalKey(AccountCode),
  /** One rep's customers. */
  repCode: FollowFilters.repCode,
  /** Those of the rep the signed-in user is linked to. */
  myCustomers: FollowFilters.myCustomers,
});
export type JobProfitInput = typeof JobProfitInput.Type;

/**
 * In Canadian dollars, each figure as in `JobMargin` and `JobCosts`. An order line made by several
 * jobs is one row, its first job's, with all their costs, on the day the last of them was
 * completed.
 */
export const JobProfitLine = Schema.Struct({
  woNo: Schema.Int,
  completedOn: IsoDate,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** The customer's. */
  repCode: Schema.NullOr(Schema.String),
  repName: Schema.NullOr(Schema.String),
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  soldQty: Schema.Number,
  /** False while the order line still has some to ship: `soldQty` is what was ordered. */
  shipped: Schema.Boolean,
  /** Null for staff without `prices.view`. */
  sales: Schema.NullOr(Schema.Number),
  quotedCost: Schema.NullOr(Schema.Number),
  material: Schema.Number,
  labour: Schema.Number,
  /** Time was booked on them with no labour rate: `labour` leaves it out. */
  noRateMachines: Schema.Array(Schema.String),
  outwork: Schema.Number,
  /** Freight, duty and other supplier charges on what was bought for it. */
  landed: Schema.Number,
  /** The four together; null when nothing was recorded on the job. */
  actualCost: Schema.NullOr(Schema.Number),
});
export type JobProfitLine = typeof JobProfitLine.Type;

/** A return whose goods were scrapped, or a complaint that links the job. */
export const RedoSource = Schema.Literals(["return", "complaint"]);

export const RedoCostsInput = Schema.Struct({
  ...DateRange,
  customerCode: Schema.optionalKey(AccountCode),
});
export type RedoCostsInput = typeof RedoCostsInput.Type;

/**
 * In Canadian dollars. A job counts in the weeks its board and other material was issued in, less
 * what came back; one raised in the range with none issued in it shows once, at 0, in the week it
 * was raised.
 */
export const RedoCostLine = Schema.Struct({
  /** A Monday. */
  weekOf: IsoDate,
  woNo: Schema.Int,
  status: WorksOrderStatus,
  raisedOn: IsoDate,
  source: RedoSource,
  /** The return's or complaint's. */
  sourceNo: Schema.Int,
  /** In words. */
  reason: Schema.String,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** What it makes again; null when nothing says which. */
  originalOrderNo: Schema.NullOr(Schema.Int),
  originalWoNo: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  material: Schema.Number,
});
export type RedoCostLine = typeof RedoCostLine.Type;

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
  Rpc.make("jobProfit", {
    payload: JobProfitInput,
    success: Schema.Array(JobProfitLine),
    error: ValidationFailed,
  }),
  /** Jobs that make goods again, by week. */
  Rpc.make("redoCosts", {
    payload: RedoCostsInput,
    success: Schema.Array(RedoCostLine),
    error: ValidationFailed,
  }),
  Rpc.make("productionDowntime", {
    payload: ProductionReportInput,
    success: Schema.Array(DowntimeLine),
    error: ValidationFailed,
  }),
  Rpc.make("productionWaste", {
    payload: ProductionReportInput,
    success: ProductionWaste,
    error: ValidationFailed,
  }),
  Rpc.make("productionOee", {
    payload: ProductionReportInput,
    success: Schema.Struct({
      machines: Schema.Array(MachineOee),
      /** Weighted by planned hours; null when no machine has one. */
      plantOee: Schema.NullOr(Schema.Number),
    }),
    error: ValidationFailed,
  }),
).middleware(Authentication) {}
