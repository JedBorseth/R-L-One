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
 * OrderlineBOX PCKe026, Planning > Production Planning. Filtering on the board gives the material
 * availability view (`Avail`).
 */

/** Of the board each job still needs. */
export const ProductionPlanBoardFilter = Schema.Literals(["all", "in_stock", "short"]);

export const ProductionPlanInput = Schema.Struct({
  /** Omit for every outstanding job due by `dueTo`. */
  dueFrom: Schema.optionalKey(IsoDate),
  dueTo: IsoDate,
  customerCode: Schema.optionalKey(AccountCode),
  /** A kit's component jobs with it (`FindOrder`). */
  orderNo: Schema.optionalKey(PositiveInt),
  /** `nextMachineCode` of the job. */
  currentMachineCode: Schema.optionalKey(CurrentMachineFilter),
  /** Default `all`. Jobs whose spec names no board count as in stock. */
  board: Schema.optionalKey(ProductionPlanBoardFilter),
  /** Open and in progress only, without. */
  includeComplete: Schema.optionalKey(Schema.Boolean),
  ...FollowFilters,
  ...Paging,
});
export type ProductionPlanInput = typeof ProductionPlanInput.Type;

export class ProductionPlanRow extends Schema.Class<ProductionPlanRow>("ProductionPlanRow")({
  woNo: Schema.Int,
  status: WorksOrderStatus,
  orderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  /** The line's, or the order's; empty with neither. */
  customerPo: Schema.String,
  /** The spec's customer ref; empty with none. */
  customerRef: Schema.String,
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  /** Null (or absent) when the job makes none. */
  sample: Schema.optionalKey(Schema.NullOr(JobSample)),
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  description: Schema.String,
  printed: Schema.Boolean,
  /** Glued, stitched, taped, none. */
  closure: Schema.String,
  quantity: Schema.Number,
  dueOn: IsoDate,
  /** The earliest of an operation still to do. */
  plannedOn: Schema.NullOr(IsoDate),
  /** In route order, e.g. "JLP GL1"; a supplier's step shows as "outwork". */
  route: Schema.String,
  /**
   * Of its first operation still to do ("outwork" when a supplier does it); null once every step is
   * done.
   */
  nextMachineCode: Schema.NullOr(Schema.String),
  /**
   * Of its steps still to run in-house, once a step: those with no run speed are planned at their
   * setup hours only.
   */
  noSpeedMachines: Schema.Array(Schema.String),
  /** That the quantity fills at the spec's pallet quantity; null when the spec has none. */
  pallets: Schema.NullOr(Schema.Int),
  jobSheetPrinted: Schema.Boolean,
  /** Null when the spec names no board. */
  board: Schema.NullOr(JobBoard),
}) {}

export class ProductionPlanRpcs extends RpcGroup.make(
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
