import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  FollowFilters,
  IsoDate,
  ListPage,
  PageRequest,
  Paging,
  PositiveInt,
  ValidationFailed,
} from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { JobBoard } from "./JobBoard.ts";
import { CurrentMachineFilter, WorksOrderStatus } from "./Production.ts";
import { JobSample } from "./Spec.ts";

/**
 * The Production Plan (OrderlineBOX PCKe026, Planning > Production Planning): every job due in
 * a date range with its order line, its route and current machine, and its board: grade,
 * supplier, board PO and when it is due, and the board in stock. Filtering on the board gives
 * the material availability view (`Avail`): the jobs whose board is here, or those short of it.
 */

/** `in_stock`: the board each job still needs is here; `short`: it is not. */
export const ProductionPlanBoardFilter = Schema.Literals(["all", "in_stock", "short"]);
export type ProductionPlanBoardFilter = typeof ProductionPlanBoardFilter.Type;

export const ProductionPlanInput = Schema.Struct({
  /** Jobs due on or after this day; omit for every outstanding job due by `dueTo`. */
  dueFrom: Schema.optionalKey(IsoDate),
  /** Jobs due on or before this day. */
  dueTo: IsoDate,
  customerCode: Schema.optionalKey(AccountCode),
  /** Jobs made for this sales order, a kit's component jobs with it (`FindOrder`). */
  orderNo: Schema.optionalKey(PositiveInt),
  /** Jobs whose current machine (`nextMachineCode`) is this one. */
  currentMachineCode: Schema.optionalKey(CurrentMachineFilter),
  /** Default `all`. Jobs whose spec names no board count as in stock. */
  board: Schema.optionalKey(ProductionPlanBoardFilter),
  /** Completed jobs too (default: open and in progress only). */
  includeComplete: Schema.optionalKey(Schema.Boolean),
  ...FollowFilters,
  ...Paging,
});
export type ProductionPlanInput = typeof ProductionPlanInput.Type;

/** One job on the Production Plan. */
export class ProductionPlanRow extends Schema.Class<ProductionPlanRow>("ProductionPlanRow")({
  woNo: Schema.Int,
  status: WorksOrderStatus,
  orderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  /** The customer's own reference for the part (the spec's customer ref); empty with none. */
  customerRef: Schema.String,
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  /** The sample the job makes; null (or absent) for every other job. */
  sample: Schema.optionalKey(Schema.NullOr(JobSample)),
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  description: Schema.String,
  /** The spec is printed. */
  printed: Schema.Boolean,
  /** The spec's closure (glued, stitched, taped, none). */
  closure: Schema.String,
  quantity: Schema.Number,
  /** The day it is due to go out. */
  dueOn: IsoDate,
  /** Earliest planned day of an operation still to do; null when none is planned. */
  plannedOn: Schema.NullOr(IsoDate),
  /** The job's machines in route order, e.g. "JLP GL1"; a supplier's step shows as "outwork". */
  route: Schema.String,
  /**
   * The job's current machine: of its first operation still to do ("outwork" when a supplier
   * does it); null once every step is done.
   */
  nextMachineCode: Schema.NullOr(Schema.String),
  /**
   * The machines of its steps still to run in-house that have no run speed, once a step: those
   * steps are planned at their setup hours only.
   */
  noSpeedMachines: Schema.Array(Schema.String),
  /** Pallets the quantity fills at the spec's pallet quantity; null when the spec has none. */
  pallets: Schema.NullOr(Schema.Int),
  jobSheetPrinted: Schema.Boolean,
  /** Null when the spec names no board. */
  board: Schema.NullOr(JobBoard),
}) {}

export class ProductionPlanRpcs extends RpcGroup.make(
  /** Jobs due in a range, due first, with their order line, route and board. */
  Rpc.make("productionPlan", {
    payload: ProductionPlanInput,
    success: Schema.Array(ProductionPlanRow),
    error: ValidationFailed,
  }),
  /** `productionPlan` a page at a time, with no cap. */
  Rpc.make("pageProductionPlan", {
    payload: { ...ProductionPlanInput.fields, ...PageRequest },
    success: ListPage(ProductionPlanRow),
    error: ValidationFailed,
  }),
).middleware(Authentication) {}
