import {
  type AddStandardMaterialsInput,
  AlreadyExists,
  ApplyMachineStandardsResult,
  BOARD_TESTS,
  type BoardCombination,
  boardGradeName,
  boardTestOfName,
  boardTestOptionLabel,
  businessDate,
  CalendarDay,
  type CalendarDayClass,
  CalendarRangeResult,
  CopyMachineCalendarResult,
  type CreateMachineInput,
  type CreateMaterialInput,
  type CreateStyleInput,
  cleanCombination,
  Flute,
  InvalidState,
  type IsoDate,
  Machine,
  type MachineAlternate,
  type MachineCapability,
  Material,
  NotFound,
  type SetCalendarDaysInput,
  Style,
  StyleComponent,
  type StyleComponentInput,
  StyleDetail,
  StyleRouteOp,
  type StyleRouteOpInput,
  SupplierMaterial,
  type UnknownReference,
  type UpdateMachineInput,
  type UpdateMaterialInput,
  type UpdateStyleInput,
  type UpsertSupplierMaterialInput,
  ValidationFailed,
  wallOfFlute,
} from "@rl-one/domain";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { containsPattern } from "../customers/sqlHelpers.ts";
import { References } from "../shared/index.ts";
import { VERSION_ORDERED } from "../shared/sampleParts.ts";
import { replaceBands } from "./priceHistory.ts";
import { RouteOps } from "./RouteOps.ts";
import { decodeRows, toColumns } from "./sqlSupport.ts";

export interface FlutePatch {
  readonly code: string;
  readonly description?: string;
  readonly glueFlap16ths?: number;
  readonly thickness16ths?: number;
  readonly stackHeight?: number;
  readonly active?: boolean;
  readonly boardFlutes?: ReadonlyArray<string>;
  readonly takeUp?: number;
  readonly cellDiffFrom16ths?: number;
  readonly cellDiffTo16ths?: number;
}

export interface CalendarDayInput {
  readonly machineCode?: string;
  readonly day: IsoDate;
  readonly hours: number;
  readonly catchUp?: boolean;
  readonly dayClass?: CalendarDayClass;
  readonly note?: string;
}

export interface CalendarQuery {
  readonly machineCode?: string;
  readonly includePlant?: boolean;
  readonly from?: IsoDate;
  readonly to?: IsoDate;
}

const fluteColumns = {
  description: "description",
  glueFlap16ths: "glue_flap_16ths",
  thickness16ths: "thickness_16ths",
  stackHeight: "stack_height",
  active: "active",
  boardFlutes: "board_flutes",
  takeUp: "take_up",
  cellDiffFrom16ths: "cell_diff_from_16ths",
  cellDiffTo16ths: "cell_diff_to_16ths",
};

const styleColumns = {
  description: "description",
  flapRequired: "flap_required",
  twoDimensional: "two_dimensional",
  manualDimensions: "manual_dimensions",
  nonCorrugated: "non_corrugated",
  minJobValue: "min_job_value",
  live: "live",
  dimsMode: "dims_mode",
  blankLayout: "blank_layout",
  flatPct: "flat_pct",
  printScores: "print_scores",
  multiDepth: "multi_depth",
  divisions: "divisions",
  buffers: "buffers",
  pads: "pads",
  slits: "slits",
  reverseSlits: "reverse_slits",
  stackFactorPct: "stack_factor_pct",
};

/** A style's columns from a create or update: `dimsMode` and `manualDimensions` kept in step. */
const styleRow = (input: Omit<UpdateStyleInput, "id">): Record<string, unknown> => {
  const row = toColumns(input, styleColumns);
  if (input.dimsMode !== undefined) {
    row.manual_dimensions = input.dimsMode === "manual";
  } else if (input.manualDimensions !== undefined) {
    row.dims_mode = input.manualDimensions ? "manual" : "calculated";
  }
  return row;
};

/** Whether a style's saved route is `steps`: a field left out of a step matches anything. */
const isRoute = (saved: StyleDetail["route"], steps: ReadonlyArray<StyleRouteOpInput>) =>
  saved.length === steps.length &&
  steps.every((step) => {
    const now = saved.find((s) => s.seq === step.seq);
    return (
      now !== undefined &&
      Object.entries(step).every(([key, value]) => now[key as keyof typeof step] === value)
    );
  });

/** The grade's linerboard combination as stored: JSON, or null when blank or cleared. */
const combinationColumn = (input: {
  readonly boardCombination?: BoardCombination | null;
}): Record<string, unknown> => {
  if (input.boardCombination === undefined) return {};
  const combination = cleanCombination(input.boardCombination);
  return { board_combination: combination === null ? null : JSON.stringify(combination) };
};

const materialColumns = {
  grade: "grade",
  fluteCode: "flute_code",
  boardType: "board_type",
  description: "description",
  lbsPerMsf: "lbs_per_msf",
  ect: "ect",
  burstLbs: "burst_lbs",
  active: "active",
};

const machineColumns = {
  description: "description",
  operationCode: "operation_code",
  costCentreCode: "cost_centre_code",
  operators: "operators",
  runSpeed: "run_speed",
  setupMinutes: "setup_minutes",
  hoursPerDay: "hours_per_day",
  labourRate: "labour_rate",
  variableRate: "variable_rate",
  fixedRate: "fixed_rate",
  minOrderQty: "min_order_qty",
  minOrderPenalty: "min_order_penalty",
  boardWastePct: "board_waste_pct",
  capabilities: "capabilities",
  planningResourceCode: "planning_resource_code",
  isPlanningResource: "is_planning_resource",
  planningSeq: "planning_seq",
  active: "active",
  minSheetWidth16ths: "min_sheet_width_16ths",
  maxSheetWidth16ths: "max_sheet_width_16ths",
  minSheetLength16ths: "min_sheet_length_16ths",
  maxSheetLength16ths: "max_sheet_length_16ths",
  minPanel16ths: "min_panel_16ths",
  maxPanel16ths: "max_panel_16ths",
  minChop16ths: "min_chop_16ths",
  maxChop16ths: "max_chop_16ths",
  deckleTrim16ths: "deckle_trim_16ths",
  chopTrim16ths: "chop_trim_16ths",
  extraOperators: "extra_operators",
  extraOperatorsWidth16ths: "extra_operators_width_16ths",
  extraOperatorsLength16ths: "extra_operators_length_16ths",
  dayStart: "day_start",
  maxTools: "max_tools",
  maxKnives: "max_knives",
  maxReverseTools: "max_reverse_tools",
  minBoardFt2: "min_board_ft2",
  maxOrderQty: "max_order_qty",
};

/**
 * A job's board sheet from its spec version `v`, sixteenths, as production works it out
 * (`SHEET_COLUMNS` in production/rows.ts): the sheet ordered, else the stock sheet, else the
 * blank times the number out plus trim.
 */
const JOB_SHEET_COLUMNS = `
  CASE WHEN v.sheet_deckle_16ths > 0 AND v.sheet_chop_16ths > 0 THEN v.sheet_deckle_16ths
       ELSE coalesce((SELECT sbp.deckle_16ths FROM parts sbp WHERE sbp.id = v.stock_board_part_id),
                     CASE WHEN v.blank_width_16ths > 0
                          THEN v.blank_width_16ths * v.number_out_deckle + v.trim_deckle_16ths END)
  END AS "sheetWidth16ths",
  CASE WHEN v.sheet_deckle_16ths > 0 AND v.sheet_chop_16ths > 0 THEN v.sheet_chop_16ths
       ELSE coalesce((SELECT sbp.chop_16ths FROM parts sbp WHERE sbp.id = v.stock_board_part_id),
                     CASE WHEN v.blank_length_16ths > 0
                          THEN v.blank_length_16ths * v.number_out_chop + v.trim_chop_16ths END)
  END AS "sheetLength16ths"`;

/** The most days `setCalendarDays` and `clearCalendarDays` cover at once. */
const MAX_RANGE_DAYS = 366;

const isoAddDays = (day: string, days: number): string => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const rangeDays = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

type Errors = NotFound | UnknownReference | ValidationFailed;

/**
 * Estimating master data: flutes, styles and their standard routes, board materials and
 * supplier prices, machines, and the plant/machine calendar.
 */
export class EstimatingRepo extends Context.Service<
  EstimatingRepo,
  {
    readonly listFlutes: (includeInactive: boolean) => Effect.Effect<ReadonlyArray<Flute>>;
    readonly upsertFlute: (input: FlutePatch) => Effect.Effect<Flute>;

    readonly listStyles: (query: {
      readonly styleNo?: string;
      readonly fluteCode?: string;
      readonly includeRetired?: boolean;
    }) => Effect.Effect<ReadonlyArray<Style>>;
    readonly getStyle: (id: number) => Effect.Effect<StyleDetail, NotFound>;
    readonly createStyle: (
      input: CreateStyleInput,
    ) => Effect.Effect<StyleDetail, AlreadyExists | Errors>;
    readonly updateStyle: (input: UpdateStyleInput) => Effect.Effect<StyleDetail, NotFound>;
    readonly setStyleRoute: (
      id: number,
      route: ReadonlyArray<StyleRouteOpInput>,
      seen?: ReadonlyArray<StyleRouteOpInput>,
    ) => Effect.Effect<StyleDetail, Errors>;
    readonly cloneStyle: (input: {
      readonly id: number;
      readonly styleNo: string;
      readonly fluteCode: string;
      readonly description?: string;
    }) => Effect.Effect<StyleDetail, AlreadyExists | NotFound>;

    readonly listMaterials: (query: {
      readonly search?: string;
      readonly fluteCode?: string;
      readonly includeInactive?: boolean;
    }) => Effect.Effect<ReadonlyArray<Material>>;
    readonly createMaterial: (
      input: CreateMaterialInput,
    ) => Effect.Effect<Material, AlreadyExists | NotFound>;
    readonly updateMaterial: (
      input: UpdateMaterialInput,
    ) => Effect.Effect<Material, AlreadyExists | NotFound>;
    readonly addStandardMaterials: (
      input: AddStandardMaterialsInput,
    ) => Effect.Effect<ReadonlyArray<Material>, NotFound | ValidationFailed>;

    readonly listSupplierMaterials: (query: {
      readonly materialId?: number;
      readonly supplierCode?: string;
      readonly includeInactive?: boolean;
    }) => Effect.Effect<ReadonlyArray<SupplierMaterial>>;
    readonly upsertSupplierMaterial: (
      input: UpsertSupplierMaterialInput,
    ) => Effect.Effect<SupplierMaterial, Errors>;
    readonly deleteSupplierMaterial: (id: number) => Effect.Effect<void, NotFound | InvalidState>;

    readonly listMachines: (query: {
      readonly includeInactive?: boolean;
      readonly capability?: MachineCapability;
      readonly planningResourcesOnly?: boolean;
    }) => Effect.Effect<ReadonlyArray<Machine>>;
    readonly getMachine: (code: string) => Effect.Effect<Machine, NotFound>;
    readonly createMachine: (
      input: CreateMachineInput,
    ) => Effect.Effect<Machine, AlreadyExists | Errors>;
    readonly updateMachine: (input: UpdateMachineInput) => Effect.Effect<Machine, Errors>;

    readonly listCalendarDays: (
      query: CalendarQuery,
    ) => Effect.Effect<ReadonlyArray<CalendarDay>, NotFound>;
    readonly setCalendarDay: (
      input: CalendarDayInput,
    ) => Effect.Effect<CalendarDay, NotFound | ValidationFailed>;
    readonly deleteCalendarDay: (id: number) => Effect.Effect<void, NotFound>;
    readonly setCalendarDays: (
      input: SetCalendarDaysInput,
    ) => Effect.Effect<CalendarRangeResult, NotFound | ValidationFailed>;
    readonly clearCalendarDays: (input: {
      readonly machineCode?: string;
      readonly from: IsoDate;
      readonly to: IsoDate;
    }) => Effect.Effect<CalendarRangeResult, NotFound | ValidationFailed>;
    readonly copyMachineCalendar: (input: {
      readonly machineCode: string;
      readonly from?: IsoDate;
      readonly includeWorkingWeek?: boolean;
    }) => Effect.Effect<CopyMachineCalendarResult, NotFound>;
    readonly applyMachineStandards: (
      code: string,
    ) => Effect.Effect<ApplyMachineStandardsResult, NotFound>;
  }
>()("rl-one/estimating/EstimatingRepo") {
  static readonly layer = Layer.effect(
    EstimatingRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const routeOps = yield* RouteOps;

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      const decodeFlutes = decodeRows(Flute);
      const decodeStyles = decodeRows(Style);
      const decodeRouteOps = decodeRows(StyleRouteOp);
      const decodeComponents = decodeRows(StyleComponent);
      const decodeMaterials = decodeRows(Material);
      const decodeSupplierMaterials = decodeRows(SupplierMaterial);
      const decodeMachines = decodeRows(Machine);
      const decodeCalendarDays = decodeRows(CalendarDay);
      const decodeIds = decodeRows(Schema.Struct({ id: Schema.Int }));
      const decodeSupplierCurrency = decodeRows(Schema.Struct({ currencyCode: Schema.String }));
      const decodeCounts = decodeRows(Schema.Struct({ n: Schema.Int }));

      const exists = (statement: Effect.Effect<ReadonlyArray<unknown>, unknown>) =>
        statement.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      // -- Flutes ---------------------------------------------------------------------

      const fluteSelect = sql`
        SELECT code, description, glue_flap_16ths AS "glueFlap16ths",
               thickness_16ths AS "thickness16ths", stack_height AS "stackHeight", active,
               board_flutes AS "boardFlutes", take_up::float8 AS "takeUp",
               cell_diff_from_16ths AS "cellDiffFrom16ths", cell_diff_to_16ths AS "cellDiffTo16ths"
        FROM flutes
      `;

      const listFlutes = Effect.fn("EstimatingRepo.listFlutes")(function* (
        includeInactive: boolean,
      ) {
        return yield* decodeFlutes(sql`
          ${fluteSelect} WHERE ${includeInactive ? sql`true` : sql`active`} ORDER BY code
        `);
      });

      const requireFlute = Effect.fn("EstimatingRepo.requireFlute")(function* (code: string) {
        const found = yield* exists(sql`SELECT 1 FROM flutes WHERE code = ${code}`);
        if (!found) return yield* new NotFound({ entity: "Flute", key: code });
      });

      const upsertFlute = Effect.fn("EstimatingRepo.upsertFlute")(function* (input: FlutePatch) {
        const patch = toColumns(input, fluteColumns);
        if (input.boardFlutes !== undefined) patch.board_flutes = [...input.boardFlutes];
        const onConflict =
          Object.keys(patch).length === 0
            ? sql`DO NOTHING`
            : sql`DO UPDATE SET ${sql.update(patch)}`;
        yield* sql`
          INSERT INTO flutes ${sql.insert({ code: input.code, ...patch })}
          ON CONFLICT (code) ${onConflict}
        `.pipe(Effect.orDie);
        const [flute] = yield* decodeFlutes(sql`${fluteSelect} WHERE code = ${input.code}`);
        return flute!;
      });

      // -- Styles ---------------------------------------------------------------------

      const styleSelect = sql`
        SELECT id, style_no AS "styleNo", flute_code AS "fluteCode", description,
               flap_required AS "flapRequired", two_dimensional AS "twoDimensional",
               manual_dimensions AS "manualDimensions", non_corrugated AS "nonCorrugated",
               min_job_value::float8 AS "minJobValue", live, dims_mode AS "dimsMode",
               blank_layout AS "blankLayout", flat_pct::float8 AS "flatPct",
               print_scores AS "printScores", multi_depth AS "multiDepth", divisions, buffers,
               pads, slits, reverse_slits AS "reverseSlits",
               stack_factor_pct::float8 AS "stackFactorPct"
        FROM styles
      `;

      const listStyles = Effect.fn("EstimatingRepo.listStyles")(function* (query: {
        readonly styleNo?: string;
        readonly fluteCode?: string;
        readonly includeRetired?: boolean;
      }) {
        const where = sql.and([
          query.styleNo === undefined ? sql`true` : sql`style_no = ${query.styleNo}`,
          query.fluteCode === undefined ? sql`true` : sql`flute_code = ${query.fluteCode}`,
          query.includeRetired ? sql`true` : sql`live`,
        ]);
        return yield* decodeStyles(
          sql`${styleSelect} WHERE ${where} ORDER BY style_no, flute_code`,
        );
      });

      const getStyle = Effect.fn("EstimatingRepo.getStyle")(function* (id: number) {
        const [style] = yield* decodeStyles(sql`${styleSelect} WHERE id = ${id}`);
        if (!style) return yield* new NotFound({ entity: "Style", key: String(id) });
        const route = yield* decodeRouteOps(sql`
          SELECT seq, machine_code AS "machineCode", operation_code AS "operationCode",
                 cost_centre_code AS "costCentreCode",
                 setup_minutes AS "setupMinutes", run_speed::float8 AS "runSpeed", operators,
                 outside_process_code AS "outsideProcessCode",
                 join_condition AS "joinCondition", print_colours AS "printColours",
                 hand_holes AS "handHoles", component_no AS "componentNo",
                 stock_board AS "stockBoard", die_cut AS "dieCut", case_maker AS "caseMaker"
          FROM style_route_ops WHERE style_id = ${id} ORDER BY seq
        `);
        const components = yield* decodeComponents(sql`
          SELECT component_no AS "componentNo", description, quantity
          FROM style_components WHERE style_id = ${id} ORDER BY component_no
        `);
        return new StyleDetail({ ...style, components, route });
      });

      const writeComponents = Effect.fn("EstimatingRepo.writeComponents")(function* (
        id: number,
        components: ReadonlyArray<StyleComponentInput>,
      ) {
        yield* sql`DELETE FROM style_components WHERE style_id = ${id}`.pipe(Effect.orDie);
        const rows: Array<Record<string, unknown>> = components.map((c, i) => ({
          style_id: id,
          component_no: i + 1,
          description: c.description.trim(),
          quantity: c.quantity,
        }));
        if (Arr.isReadonlyArrayNonEmpty(rows)) {
          yield* sql`INSERT INTO style_components ${sql.insert(rows)}`.pipe(Effect.orDie);
        }
      });

      const writeStyleRoute = Effect.fn("EstimatingRepo.writeStyleRoute")(function* (
        id: number,
        route: ReadonlyArray<StyleRouteOpInput>,
      ) {
        const ops = yield* routeOps.resolve(route);
        const given = new Map(route.map((op) => [op.seq, op]));
        const codes = [...new Set(ops.map((op) => op.machine_code))];
        const centres = new Map(
          (codes.length === 0
            ? []
            : yield* sql<{ code: string; costCentreCode: string | null }>`
                SELECT code, cost_centre_code AS "costCentreCode"
                FROM machines WHERE ${sql.in("code", codes)}
              `.pipe(Effect.orDie)
          ).map((m) => [m.code, m.costCentreCode]),
        );
        const rows: Array<Record<string, unknown>> = [];
        for (const op of ops) {
          const input = given.get(op.seq);
          const costCentre =
            input?.costCentreCode === undefined
              ? (centres.get(op.machine_code) ?? null)
              : input.costCentreCode;
          yield* references.check("route.costCentreCode", "cost_centre", costCentre);
          rows.push({
            style_id: id,
            seq: op.seq,
            machine_code: op.machine_code,
            operation_code: op.operation_code,
            cost_centre_code: costCentre,
            setup_minutes: op.setup_minutes,
            run_speed: op.run_speed,
            operators: op.operators,
            outside_process_code: op.outside_process_code,
            join_condition: input?.joinCondition ?? "any",
            print_colours: input?.printColours ?? null,
            hand_holes: input?.handHoles ?? false,
            component_no: input?.componentNo ?? null,
            stock_board: input?.stockBoard ?? "any",
            die_cut: input?.dieCut ?? "any",
            case_maker: input?.caseMaker ?? "any",
          });
        }
        yield* sql`DELETE FROM style_route_ops WHERE style_id = ${id}`.pipe(Effect.orDie);
        if (Arr.isReadonlyArrayNonEmpty(rows)) {
          yield* sql`INSERT INTO style_route_ops ${sql.insert(rows)}`.pipe(Effect.orDie);
        }
      });

      const createStyle = Effect.fn("EstimatingRepo.createStyle")(function* (
        input: CreateStyleInput,
      ) {
        const id = yield* transaction(
          Effect.gen(function* () {
            yield* requireFlute(input.fluteCode);
            const taken = yield* exists(sql`
              SELECT 1 FROM styles WHERE style_no = ${input.styleNo} AND flute_code = ${input.fluteCode}
            `);
            if (taken) {
              return yield* new AlreadyExists({
                entity: "Style",
                key: `${input.styleNo}/${input.fluteCode}`,
              });
            }
            const [row] = yield* decodeIds(sql`
              INSERT INTO styles ${sql.insert({
                style_no: input.styleNo,
                flute_code: input.fluteCode,
                ...styleRow(input),
              })}
              RETURNING id
            `);
            if (input.components) yield* writeComponents(row!.id, input.components);
            if (input.route) yield* writeStyleRoute(row!.id, input.route);
            return row!.id;
          }),
        );
        return yield* getStyle(id).pipe(Effect.orDie);
      });

      const updateStyle = Effect.fn("EstimatingRepo.updateStyle")(function* (
        input: UpdateStyleInput,
      ) {
        const patch = styleRow(input);
        yield* transaction(
          Effect.gen(function* () {
            const found = yield* exists(
              sql`SELECT 1 FROM styles WHERE id = ${input.id} FOR UPDATE`,
            );
            if (!found) return yield* new NotFound({ entity: "Style", key: String(input.id) });
            if (Object.keys(patch).length > 0) {
              yield* sql`UPDATE styles SET ${sql.update(patch)} WHERE id = ${input.id}`.pipe(
                Effect.orDie,
              );
            }
            if (input.components) yield* writeComponents(input.id, input.components);
          }),
        );
        return yield* getStyle(input.id);
      });

      const cloneStyle = Effect.fn("EstimatingRepo.cloneStyle")(function* (input: {
        readonly id: number;
        readonly styleNo: string;
        readonly fluteCode: string;
        readonly description?: string;
      }) {
        const id = yield* transaction(
          Effect.gen(function* () {
            const source = yield* exists(sql`SELECT 1 FROM styles WHERE id = ${input.id}`);
            if (!source) return yield* new NotFound({ entity: "Style", key: String(input.id) });
            yield* requireFlute(input.fluteCode);
            const taken = yield* exists(sql`
              SELECT 1 FROM styles
              WHERE style_no = ${input.styleNo} AND flute_code = ${input.fluteCode}
            `);
            if (taken) {
              return yield* new AlreadyExists({
                entity: "Style",
                key: `${input.styleNo}/${input.fluteCode}`,
              });
            }
            const copied = sql.literal(
              "flap_required, two_dimensional, manual_dimensions, non_corrugated, min_job_value, " +
                "dims_mode, blank_layout, flat_pct, print_scores, multi_depth, divisions, " +
                "buffers, pads, slits, reverse_slits, stack_factor_pct",
            );
            const [row] = yield* decodeIds(sql`
              INSERT INTO styles (style_no, flute_code, description, live, ${copied})
              SELECT ${input.styleNo}, ${input.fluteCode},
                     coalesce(${input.description ?? null}::text, description), true, ${copied}
              FROM styles WHERE id = ${input.id}
              RETURNING id
            `);
            const newId = row!.id;
            yield* sql`
              INSERT INTO style_components (style_id, component_no, description, quantity)
              SELECT ${newId}, component_no, description, quantity
              FROM style_components WHERE style_id = ${input.id}
            `.pipe(Effect.orDie);
            yield* sql`
              INSERT INTO style_route_ops (style_id, seq, machine_code, operation_code,
                                           cost_centre_code, setup_minutes, run_speed, operators,
                                           outside_process_code, join_condition, print_colours,
                                           hand_holes, component_no, stock_board, die_cut,
                                           case_maker)
              SELECT ${newId}, seq, machine_code, operation_code, cost_centre_code, setup_minutes,
                     run_speed, operators, outside_process_code, join_condition, print_colours,
                     hand_holes, component_no, stock_board, die_cut, case_maker
              FROM style_route_ops WHERE style_id = ${input.id}
            `.pipe(Effect.orDie);
            return newId;
          }),
        );
        return yield* getStyle(id).pipe(Effect.orDie);
      });

      const setStyleRoute = Effect.fn("EstimatingRepo.setStyleRoute")(function* (
        id: number,
        route: ReadonlyArray<StyleRouteOpInput>,
        seen?: ReadonlyArray<StyleRouteOpInput>,
      ) {
        yield* transaction(
          Effect.gen(function* () {
            const found = yield* exists(sql`SELECT 1 FROM styles WHERE id = ${id} FOR UPDATE`);
            if (!found) return yield* new NotFound({ entity: "Style", key: String(id) });
            if (seen !== undefined) {
              const now = (yield* getStyle(id)).route;
              if (!isRoute(now, seen)) {
                // The same save sent again: it is already in.
                if (isRoute(now, route)) return;
                return yield* new ValidationFailed({
                  message:
                    "Someone else changed this route since you opened it. Close this and open it again to see their steps.",
                });
              }
            }
            yield* writeStyleRoute(id, route);
          }),
        );
        return yield* getStyle(id);
      });

      // -- Materials ------------------------------------------------------------------

      const materialSelect = sql`
        SELECT id, grade, flute_code AS "fluteCode", board_type AS "boardType", description,
               lbs_per_msf::float8 AS "lbsPerMsf", ect, burst_lbs AS "burstLbs",
               board_combination AS "boardCombination", active
        FROM materials
      `;

      const listMaterials = Effect.fn("EstimatingRepo.listMaterials")(function* (query: {
        readonly search?: string;
        readonly fluteCode?: string;
        readonly includeInactive?: boolean;
      }) {
        const where = sql.and([
          query.search === undefined
            ? sql`true`
            : sql`(grade ILIKE ${containsPattern(query.search)} OR description ILIKE ${containsPattern(query.search)})`,
          query.fluteCode === undefined ? sql`true` : sql`flute_code = ${query.fluteCode}`,
          query.includeInactive ? sql`true` : sql`active`,
        ]);
        return yield* decodeMaterials(sql`${materialSelect} WHERE ${where} ORDER BY grade`);
      });

      const getMaterial = Effect.fn("EstimatingRepo.getMaterial")(function* (id: number) {
        const [material] = yield* decodeMaterials(sql`${materialSelect} WHERE id = ${id}`);
        if (!material) return yield* new NotFound({ entity: "Material", key: String(id) });
        return material;
      });

      const gradeTaken = (grade: string, exceptId: number) =>
        exists(
          sql`SELECT 1 FROM materials WHERE lower(grade) = lower(${grade}) AND id <> ${exceptId}`,
        );

      const createMaterial = Effect.fn("EstimatingRepo.createMaterial")(function* (
        input: CreateMaterialInput,
      ) {
        if (input.fluteCode) yield* requireFlute(input.fluteCode);
        if (yield* gradeTaken(input.grade, 0)) {
          return yield* new AlreadyExists({ entity: "Material", key: input.grade });
        }
        // A test left out is read from the grade's name: "ECT 32 C" is 32 ECT.
        const named = boardTestOfName(input.grade);
        const [row] = yield* decodeIds(sql`
          INSERT INTO materials ${sql.insert({
            ...toColumns(
              {
                ...input,
                ect: input.ect === undefined ? named.ect : input.ect,
                burstLbs: input.burstLbs === undefined ? named.burstLbs : input.burstLbs,
              },
              materialColumns,
            ),
            ...combinationColumn(input),
          })} RETURNING id
        `);
        return yield* getMaterial(row!.id);
      });

      const addStandardMaterials = Effect.fn("EstimatingRepo.addStandardMaterials")(
        function* (input: AddStandardMaterialsInput) {
          yield* requireFlute(input.fluteCode);
          const wall = wallOfFlute(input.fluteCode);
          const added: Array<Material> = [];
          for (const key of new Set(input.keys)) {
            const test = BOARD_TESTS.find((t) => t.key === key && t.wall === wall);
            if (!test) {
              return yield* new ValidationFailed({
                message: `${key} is not a standard ${wall === "DW" ? "double" : "single"} wall grade`,
              });
            }
            const grade = boardGradeName(test, input.fluteCode);
            const rows = yield* decodeIds(sql`
              INSERT INTO materials (grade, flute_code, board_type, ect, burst_lbs, description)
              VALUES (${grade}, ${input.fluteCode}, ${wall === "DW" ? "double" : "single"},
                      ${test.ect}, ${test.burstLbs}, ${boardTestOptionLabel(test)})
              ON CONFLICT (grade) DO NOTHING
              RETURNING id
            `);
            if (rows[0]) added.push(yield* getMaterial(rows[0].id));
          }
          return added;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const updateMaterial = Effect.fn("EstimatingRepo.updateMaterial")(function* (
        input: UpdateMaterialInput,
      ) {
        const before = yield* getMaterial(input.id);
        if (input.fluteCode) yield* requireFlute(input.fluteCode);
        const renamed = input.grade !== undefined && input.grade !== before.grade;
        if (renamed && (yield* gradeTaken(input.grade, input.id))) {
          return yield* new AlreadyExists({ entity: "Material", key: input.grade });
        }
        const patch = { ...toColumns(input, materialColumns), ...combinationColumn(input) };
        if (Object.keys(patch).length > 0) {
          yield* sql`UPDATE materials SET ${sql.update(patch)} WHERE id = ${input.id}`.pipe(
            Effect.orDie,
          );
        }
        return yield* getMaterial(input.id);
      });

      // -- Supplier materials ---------------------------------------------------------

      const supplierMaterialSelect = sql`
        SELECT sm.id, sm.material_id AS "materialId", m.grade, sm.supplier_code AS "supplierCode",
               sm.supplier_ref AS "supplierRef", sm.currency_code AS "currencyCode",
               sm.transport_cost::float8 AS "transportCost",
               sm.contract_prices AS "contractPrices", sm.active,
               coalesce((
                 SELECT json_agg(json_build_object(
                          'fromFt2', b.from_ft2::float8, 'toFt2', b.to_ft2::float8,
                          'pricePerMsf', b.price_per_msf::float8) ORDER BY b.band_no)
                 FROM supplier_material_price_bands b WHERE b.supplier_material_id = sm.id
               ), '[]'::json) AS bands
        FROM supplier_materials sm JOIN materials m ON m.id = sm.material_id
      `;

      const listSupplierMaterials = Effect.fn("EstimatingRepo.listSupplierMaterials")(
        function* (query: {
          readonly materialId?: number;
          readonly supplierCode?: string;
          readonly includeInactive?: boolean;
        }) {
          const where = sql.and([
            query.materialId === undefined ? sql`true` : sql`sm.material_id = ${query.materialId}`,
            query.supplierCode === undefined
              ? sql`true`
              : sql`sm.supplier_code = ${query.supplierCode}`,
            query.includeInactive ? sql`true` : sql`sm.active`,
          ]);
          return yield* decodeSupplierMaterials(
            sql`${supplierMaterialSelect} WHERE ${where} ORDER BY m.grade, sm.supplier_code`,
          );
        },
      );

      const upsertSupplierMaterial = Effect.fn("EstimatingRepo.upsertSupplierMaterial")(function* (
        input: UpsertSupplierMaterialInput,
      ) {
        const bands = input.bands;
        if (bands) {
          for (const [i, band] of bands.entries()) {
            if (band.toFt2 < band.fromFt2) {
              return yield* new ValidationFailed({
                message: `Price band ${i + 1}: to ft² is below from ft²`,
              });
            }
            const previous = bands[i - 1];
            if (previous && band.fromFt2 < previous.toFt2) {
              return yield* new ValidationFailed({
                message: `Price band ${i + 1} overlaps band ${i}: bands must ascend`,
              });
            }
          }
        }
        const id = yield* transaction(
          Effect.gen(function* () {
            yield* getMaterial(input.materialId);
            const [supplier] = yield* decodeSupplierCurrency(sql`
              SELECT currency_code AS "currencyCode" FROM suppliers
              WHERE code = ${input.supplierCode}
            `);
            if (!supplier) {
              return yield* new NotFound({ entity: "Supplier", key: input.supplierCode });
            }
            yield* references.check("currencyCode", "currency", input.currencyCode);
            const priced = yield* exists(sql`
              SELECT 1 FROM supplier_materials
              WHERE material_id = ${input.materialId} AND supplier_code = ${input.supplierCode}
            `);
            if (input.create && priced) {
              return yield* new ValidationFailed({
                message: `${input.supplierCode} already has a price for this grade: open it to change it`,
              });
            }
            const patch = toColumns(input, {
              supplierRef: "supplier_ref",
              currencyCode: "currency_code",
              transportCost: "transport_cost",
              contractPrices: "contract_prices",
              active: "active",
            });
            const onConflict =
              Object.keys(patch).length === 0
                ? sql`DO UPDATE SET material_id = EXCLUDED.material_id`
                : sql`DO UPDATE SET ${sql.update(patch)}`;
            const [row] = yield* decodeIds(sql`
                INSERT INTO supplier_materials ${sql.insert({
                  material_id: input.materialId,
                  supplier_code: input.supplierCode,
                  // A supplier prices in its own currency unless told otherwise.
                  currency_code: supplier.currencyCode,
                  ...patch,
                })}
                ON CONFLICT (material_id, supplier_code) ${onConflict}
                RETURNING id
              `);
            const id = row!.id;
            if (bands) {
              // Keeps the old and new bands in the price history when they change.
              yield* replaceBands(sql, {
                supplierMaterialId: id,
                bands,
                reason: input.reason ?? "",
              });
            }
            return id;
          }),
        );
        const [result] = yield* decodeSupplierMaterials(
          sql`${supplierMaterialSelect} WHERE sm.id = ${id}`,
        );
        return result!;
      });

      /**
       * Delete a supplier's price for a grade and its bands, unless a spec version uses it
       * (its board or a laminated inner sleeve's): then it can only be made inactive.
       */
      const deleteSupplierMaterial = Effect.fn("EstimatingRepo.deleteSupplierMaterial")(function* (
        id: number,
      ) {
        const [found] = yield* decodeSupplierMaterials(
          sql`${supplierMaterialSelect} WHERE sm.id = ${id}`,
        );
        if (!found) return yield* new NotFound({ entity: "SupplierMaterial", key: String(id) });
        const inUse = (message: string) =>
          new InvalidState({ entity: "SupplierMaterial", key: String(id), message });
        const [use] = yield* decodeCounts(sql`
            SELECT count(DISTINCT v.spec_id)::int AS n FROM spec_versions v
            WHERE v.supplier_material_id = ${id} OR v.inner_supplier_material_id = ${id}
          `);
        if (use && use.n > 0) {
          return yield* inUse(
            `${found.supplierCode}'s price for ${found.grade} is used by ${use.n} item${use.n === 1 ? "" : "s"}; make it inactive instead`,
          );
        }
        yield* sql`DELETE FROM supplier_materials WHERE id = ${id}`.pipe(Effect.orDie);
      });

      // -- Machines -------------------------------------------------------------------

      const machineSelect = sql`
        SELECT code, description, operation_code AS "operationCode",
               cost_centre_code AS "costCentreCode", operators, run_speed::float8 AS "runSpeed",
               setup_minutes AS "setupMinutes", hours_per_day::float8 AS "hoursPerDay",
               labour_rate::float8 AS "labourRate", variable_rate::float8 AS "variableRate",
               fixed_rate::float8 AS "fixedRate", min_order_qty AS "minOrderQty",
               min_order_penalty::float8 AS "minOrderPenalty",
               board_waste_pct::float8 AS "boardWastePct", capabilities,
               planning_resource_code AS "planningResourceCode",
               is_planning_resource AS "isPlanningResource", planning_seq AS "planningSeq", active,
               min_sheet_width_16ths AS "minSheetWidth16ths",
               max_sheet_width_16ths AS "maxSheetWidth16ths",
               min_sheet_length_16ths AS "minSheetLength16ths",
               max_sheet_length_16ths AS "maxSheetLength16ths",
               min_panel_16ths AS "minPanel16ths", max_panel_16ths AS "maxPanel16ths",
               min_chop_16ths AS "minChop16ths", max_chop_16ths AS "maxChop16ths",
               deckle_trim_16ths AS "deckleTrim16ths", chop_trim_16ths AS "chopTrim16ths",
               extra_operators AS "extraOperators",
               extra_operators_width_16ths AS "extraOperatorsWidth16ths",
               extra_operators_length_16ths AS "extraOperatorsLength16ths",
               day_start AS "dayStart", max_tools AS "maxTools", max_knives AS "maxKnives",
               max_reverse_tools AS "maxReverseTools", min_board_ft2::float8 AS "minBoardFt2",
               max_order_qty AS "maxOrderQty",
               coalesce((SELECT json_agg(json_build_object(
                                  'machineCode', a.alternate_code,
                                  'minSheetWidth16ths', a.min_width_16ths,
                                  'maxSheetWidth16ths', a.max_width_16ths) ORDER BY a.position)
                         FROM machine_alternates a WHERE a.machine_code = machines.code),
                        '[]'::json) AS alternates
        FROM machines
      `;

      const listMachines = Effect.fn("EstimatingRepo.listMachines")(function* (query: {
        readonly includeInactive?: boolean;
        readonly capability?: MachineCapability;
        readonly planningResourcesOnly?: boolean;
      }) {
        const where = sql.and([
          query.includeInactive ? sql`true` : sql`active`,
          query.capability === undefined
            ? sql`true`
            : sql`${query.capability} = ANY (capabilities)`,
          query.planningResourcesOnly ? sql`is_planning_resource` : sql`true`,
        ]);
        return yield* decodeMachines(sql`${machineSelect} WHERE ${where} ORDER BY code`);
      });

      const getMachine = Effect.fn("EstimatingRepo.getMachine")(function* (code: string) {
        const [machine] = yield* decodeMachines(sql`${machineSelect} WHERE code = ${code}`);
        if (!machine) return yield* new NotFound({ entity: "Machine", key: code });
        return machine;
      });

      const machinePatch = Effect.fn("EstimatingRepo.machinePatch")(function* (
        code: string,
        input: Omit<UpdateMachineInput, "code">,
        /** The machine as saved, for a change: a limit left out is checked as it stands. */
        before?: Machine,
      ) {
        yield* references.check("operationCode", "operation_code", input.operationCode);
        yield* references.check("costCentreCode", "cost_centre", input.costCentreCode);
        const resource = input.planningResourceCode;
        if (resource !== undefined && resource !== null) {
          if (resource === code) {
            return yield* new ValidationFailed({
              message: "A machine cannot be its own planning resource",
            });
          }
          yield* getMachine(resource);
        }
        const size = { ...before, ...input };
        const limits: ReadonlyArray<
          readonly [string, number | null | undefined, number | null | undefined]
        > = [
          ["sheet width", size.minSheetWidth16ths, size.maxSheetWidth16ths],
          ["sheet length", size.minSheetLength16ths, size.maxSheetLength16ths],
          ["panel", size.minPanel16ths, size.maxPanel16ths],
          ["chop", size.minChop16ths, size.maxChop16ths],
        ];
        for (const [name, min, max] of limits) {
          if (min != null && max != null && min > max) {
            return yield* new ValidationFailed({
              message: `The smallest ${name} is larger than the largest`,
            });
          }
        }
        const alternates = input.alternates;
        if (alternates !== undefined) {
          const seen = new Set<string>();
          for (const alt of alternates) {
            if (alt.machineCode === code) {
              return yield* new ValidationFailed({
                message: "A machine cannot be its own alternate",
              });
            }
            if (seen.has(alt.machineCode)) {
              return yield* new ValidationFailed({
                message: `${alt.machineCode} is listed twice as an alternate`,
              });
            }
            seen.add(alt.machineCode);
            const { minSheetWidth16ths: min, maxSheetWidth16ths: max } = alt;
            if (min != null && max != null && min > max) {
              return yield* new ValidationFailed({
                message: `The smallest board width for ${alt.machineCode} is larger than the largest`,
              });
            }
            yield* getMachine(alt.machineCode);
          }
        }
        const patch = toColumns(input, machineColumns);
        if (input.capabilities) patch.capabilities = [...new Set(input.capabilities)];
        return { patch, alternates };
      });

      /** Replaces a machine's kept alternates. */
      const saveAlternates = (code: string, alternates: ReadonlyArray<MachineAlternate>) =>
        Effect.gen(function* () {
          yield* sql`DELETE FROM machine_alternates WHERE machine_code = ${code}`;
          for (const [i, alt] of alternates.entries()) {
            yield* sql`INSERT INTO machine_alternates ${sql.insert({
              machine_code: code,
              position: i + 1,
              alternate_code: alt.machineCode,
              min_width_16ths: alt.minSheetWidth16ths,
              max_width_16ths: alt.maxSheetWidth16ths,
            })}`;
          }
        }).pipe(Effect.orDie);

      const createMachine = Effect.fn("EstimatingRepo.createMachine")(function* (
        input: CreateMachineInput,
      ) {
        const taken = yield* exists(sql`SELECT 1 FROM machines WHERE code = ${input.code}`);
        if (taken) return yield* new AlreadyExists({ entity: "Machine", key: input.code });
        const { patch, alternates } = yield* machinePatch(input.code, input);
        yield* Effect.gen(function* () {
          yield* sql`INSERT INTO machines ${sql.insert({ code: input.code, ...patch })}`;
          if (alternates !== undefined) yield* saveAlternates(input.code, alternates);
        }).pipe(sql.withTransaction, Effect.orDie);
        return yield* getMachine(input.code);
      });

      const updateMachine = Effect.fn("EstimatingRepo.updateMachine")(function* (
        input: UpdateMachineInput,
      ) {
        const before = yield* getMachine(input.code);
        const { patch, alternates } = yield* machinePatch(input.code, input, before);
        yield* Effect.gen(function* () {
          if (Object.keys(patch).length > 0) {
            yield* sql`UPDATE machines SET ${sql.update(patch)} WHERE code = ${input.code}`;
          }
          if (alternates !== undefined) yield* saveAlternates(input.code, alternates);
        }).pipe(sql.withTransaction, Effect.orDie);
        return yield* getMachine(input.code);
      });

      // -- Calendar -------------------------------------------------------------------

      const calendarSelect = sql`
        SELECT id, machine_code AS "machineCode", day::text AS day, hours::float8 AS hours,
               catch_up AS "catchUp", day_class AS "dayClass", note
        FROM calendar_days
      `;

      const listCalendarDays = Effect.fn("EstimatingRepo.listCalendarDays")(function* (
        query: CalendarQuery,
      ) {
        if (query.machineCode !== undefined) yield* getMachine(query.machineCode);
        const owner =
          query.machineCode === undefined
            ? sql`machine_code IS NULL`
            : query.includePlant
              ? sql`(machine_code = ${query.machineCode} OR machine_code IS NULL)`
              : sql`machine_code = ${query.machineCode}`;
        const where = sql.and([
          owner,
          query.from === undefined ? sql`true` : sql`day >= ${query.from}::date`,
          query.to === undefined ? sql`true` : sql`day <= ${query.to}::date`,
        ]);
        return yield* decodeCalendarDays(
          sql`${calendarSelect} WHERE ${where} ORDER BY day, machine_code NULLS FIRST`,
        );
      });

      /** A day's class from the request, checked against its hours. */
      const classOf = Effect.fn("EstimatingRepo.classOf")(function* (input: {
        readonly hours: number;
        readonly catchUp?: boolean;
        readonly dayClass?: CalendarDayClass;
      }) {
        const catchUp = input.catchUp ?? false;
        if (catchUp && input.hours <= 0) {
          return yield* new ValidationFailed({ message: "A catch-up day needs hours" });
        }
        if (input.dayClass !== undefined && catchUp && input.dayClass !== "catch_up") {
          return yield* new ValidationFailed({
            message: `A ${input.dayClass} day cannot also be a catch-up day`,
          });
        }
        const dayClass: CalendarDayClass =
          input.dayClass ?? (input.hours <= 0 ? "closed" : catchUp ? "catch_up" : "normal");
        const closed = dayClass === "closed" || dayClass === "holiday";
        if (closed && input.hours > 0) {
          return yield* new ValidationFailed({
            message: `A ${dayClass === "holiday" ? "holiday" : "closed day"} has no hours`,
          });
        }
        if (!closed && input.hours <= 0) {
          return yield* new ValidationFailed({
            message: `A ${dayClass === "catch_up" ? "catch-up" : dayClass} day needs hours`,
          });
        }
        return dayClass;
      });

      /** Checks a date range: in order and at most a year long. */
      const checkRange = (from: string, to: string) => {
        const days = rangeDays(from, to);
        if (days < 0)
          return Effect.fail(new ValidationFailed({ message: "The range ends before it starts" }));
        if (days >= MAX_RANGE_DAYS) {
          return Effect.fail(
            new ValidationFailed({ message: "Set at most a year (366 days) at once" }),
          );
        }
        return Effect.succeed(days);
      };

      const setCalendarDays = Effect.fn("EstimatingRepo.setCalendarDays")(function* (
        input: SetCalendarDaysInput,
      ) {
        if (input.machineCode !== undefined) yield* getMachine(input.machineCode);
        const span = yield* checkRange(input.from, input.to);
        const dayClass = yield* classOf(input);
        const weekdays = new Set(input.weekdays ?? [1, 2, 3, 4, 5, 6, 7]);
        const days: Array<string> = [];
        for (let i = 0; i <= span; i++) {
          const day = isoAddDays(input.from, i);
          const dow = new Date(`${day}T00:00:00Z`).getUTCDay() || 7;
          if (weekdays.has(dow)) days.push(day);
        }
        if (days.length === 0) return new CalendarRangeResult({ days: 0 });
        const keepNote = input.note === undefined;
        yield* sql`
          INSERT INTO calendar_days (machine_code, day, hours, catch_up, day_class, note)
          SELECT ${input.machineCode ?? null}, d::date, ${input.hours}, ${dayClass === "catch_up"},
                 ${dayClass}, ${input.note ?? ""}
          FROM unnest(${days}::text[]) AS d
          ON CONFLICT ((coalesce(machine_code, '')), day) DO UPDATE
            SET hours = EXCLUDED.hours, catch_up = EXCLUDED.catch_up,
                day_class = EXCLUDED.day_class,
                note = CASE WHEN ${keepNote} THEN calendar_days.note ELSE EXCLUDED.note END
        `.pipe(Effect.orDie);
        return new CalendarRangeResult({ days: days.length });
      });

      const clearCalendarDays = Effect.fn("EstimatingRepo.clearCalendarDays")(function* (input: {
        readonly machineCode?: string;
        readonly from: IsoDate;
        readonly to: IsoDate;
      }) {
        if (input.machineCode !== undefined) yield* getMachine(input.machineCode);
        yield* checkRange(input.from, input.to);
        const owner =
          input.machineCode === undefined
            ? sql`machine_code IS NULL`
            : sql`machine_code = ${input.machineCode}`;
        const deleted = yield* decodeIds(sql`
          DELETE FROM calendar_days
          WHERE ${owner} AND day BETWEEN ${input.from}::date AND ${input.to}::date
          RETURNING id
        `);
        return new CalendarRangeResult({ days: deleted.length });
      });

      const copyMachineCalendar = Effect.fn("EstimatingRepo.copyMachineCalendar")(
        function* (input: {
          readonly machineCode: string;
          readonly from?: IsoDate;
          readonly includeWorkingWeek?: boolean;
        }) {
          yield* getMachine(input.machineCode);
          const from = input.from ?? businessDate();
          const withWeek = input.includeWorkingWeek ?? true;
          return yield* transaction(
            Effect.gen(function* () {
              const targets = yield* sql<{ code: string }>`
              SELECT code FROM machines WHERE active AND code <> ${input.machineCode}
              ORDER BY code
            `;
              const codes = targets.map((t) => t.code);
              const [counts] = yield* sql<{ days: number; weekdays: number }>`
              SELECT (SELECT count(*) FROM calendar_days
                      WHERE machine_code = ${input.machineCode} AND day >= ${from}::date)::int AS days,
                     (SELECT count(*) FROM working_week_days
                      WHERE machine_code = ${input.machineCode})::int AS weekdays
            `;
              if (codes.length > 0) {
                yield* sql`
                DELETE FROM calendar_days
                WHERE machine_code IN ${sql.in(codes)} AND day >= ${from}::date
              `;
                yield* sql`
                INSERT INTO calendar_days (machine_code, day, hours, catch_up, day_class, note)
                SELECT t.code, c.day, c.hours, c.catch_up, c.day_class, c.note
                FROM calendar_days c CROSS JOIN unnest(${codes}::text[]) AS t(code)
                WHERE c.machine_code = ${input.machineCode} AND c.day >= ${from}::date
              `;
                if (withWeek) {
                  yield* sql`DELETE FROM working_week_days WHERE machine_code IN ${sql.in(codes)}`;
                  yield* sql`
                  INSERT INTO working_week_days (machine_code, weekday, hours, catch_up)
                  SELECT t.code, w.weekday, w.hours, w.catch_up
                  FROM working_week_days w CROSS JOIN unnest(${codes}::text[]) AS t(code)
                  WHERE w.machine_code = ${input.machineCode}
                `;
                }
              }
              return new CopyMachineCalendarResult({
                machines: codes.length,
                days: counts?.days ?? 0,
                weekdays: withWeek ? (counts?.weekdays ?? 0) : 0,
              });
            }),
          );
        },
      );

      const applyMachineStandards = Effect.fn("EstimatingRepo.applyMachineStandards")(function* (
        code: string,
      ) {
        const machine = yield* getMachine(code);
        return yield* transaction(
          Effect.gen(function* () {
            // Spec routes that can still change: the latest version of a current spec,
            // pending or unapproved, never ordered (docs/departures.md, "Spec
            // versions are frozen").
            const specOps = yield* sql<{ seq: number }>`
              UPDATE spec_route_ops r
              SET setup_minutes = ${machine.setupMinutes}, run_speed = ${machine.runSpeed},
                  operators = ${machine.operators}
              FROM spec_versions v JOIN specs s ON s.id = v.spec_id
              WHERE r.spec_version_id = v.id AND r.machine_code = ${code}
                AND v.version_no = s.latest_version AND NOT s.archived
                AND v.status IN ('pending', 'unapproved')
                AND NOT ${sql.literal(VERSION_ORDERED("v"))}
                AND (r.setup_minutes, r.run_speed, r.operators)
                    IS DISTINCT FROM (${machine.setupMinutes}, ${machine.runSpeed}::numeric,
                                      ${machine.operators})
              RETURNING r.seq
            `;
            // Steps of open jobs not yet started, in-house. The crew takes the extra
            // operators when the job's sheet calls for them.
            const jobOps = yield* sql<{ id: number }>`
              UPDATE job_operations o
              SET setup_minutes = ${machine.setupMinutes}, run_speed = ${machine.runSpeed},
                  operators = ${machine.operators} + CASE
                    WHEN ${machine.extraOperators} > 0 AND (
                      (${machine.extraOperatorsWidth16ths}::int IS NOT NULL
                        AND j."sheetWidth16ths" > ${machine.extraOperatorsWidth16ths}::int)
                      OR (${machine.extraOperatorsLength16ths}::int IS NOT NULL
                        AND j."sheetLength16ths" > ${machine.extraOperatorsLength16ths}::int))
                    THEN ${machine.extraOperators} ELSE 0 END
              FROM (
                SELECT w.wo_no,
                       ${sql.literal(JOB_SHEET_COLUMNS)}
                FROM works_orders w
                JOIN parts p ON p.id = w.part_id
                LEFT JOIN spec_versions v ON v.id = p.spec_version_id
                WHERE w.status IN ('open', 'in_progress')
              ) j
              WHERE o.wo_no = j.wo_no AND o.machine_code = ${code}
                AND o.completed_at IS NULL AND o.outside_process_code IS NULL
                AND NOT EXISTS (SELECT 1 FROM production_bookings b WHERE b.job_operation_id = o.id)
              RETURNING o.id
            `;
            return new ApplyMachineStandardsResult({
              specRouteOps: specOps.length,
              jobOperations: jobOps.length,
            });
          }),
        );
      });

      const setCalendarDay = Effect.fn("EstimatingRepo.setCalendarDay")(function* (
        input: CalendarDayInput,
      ) {
        if (input.machineCode !== undefined) yield* getMachine(input.machineCode);
        const dayClass = yield* classOf(input);
        const keepNote = input.note === undefined;
        const [row] = yield* decodeIds(sql`
          INSERT INTO calendar_days (machine_code, day, hours, catch_up, day_class, note)
          VALUES (${input.machineCode ?? null}, ${input.day}::date, ${input.hours},
                  ${dayClass === "catch_up"}, ${dayClass}, ${input.note ?? ""})
          ON CONFLICT ((coalesce(machine_code, '')), day) DO UPDATE
            SET hours = EXCLUDED.hours, catch_up = EXCLUDED.catch_up,
                day_class = EXCLUDED.day_class,
                note = CASE WHEN ${keepNote} THEN calendar_days.note ELSE EXCLUDED.note END
          RETURNING id
        `);
        const [day] = yield* decodeCalendarDays(sql`${calendarSelect} WHERE id = ${row!.id}`);
        return day!;
      });

      const deleteCalendarDay = Effect.fn("EstimatingRepo.deleteCalendarDay")(function* (
        id: number,
      ) {
        const deleted = yield* decodeIds(
          sql`DELETE FROM calendar_days WHERE id = ${id} RETURNING id`,
        );
        if (deleted.length === 0) {
          return yield* new NotFound({ entity: "CalendarDay", key: String(id) });
        }
      });

      return EstimatingRepo.of({
        setCalendarDays,
        clearCalendarDays,
        copyMachineCalendar,
        applyMachineStandards,
        listFlutes,
        upsertFlute,
        listStyles,
        getStyle,
        createStyle,
        updateStyle,
        setStyleRoute,
        cloneStyle,
        listMaterials,
        createMaterial,
        updateMaterial,
        addStandardMaterials,
        listSupplierMaterials,
        upsertSupplierMaterial,
        deleteSupplierMaterial,
        listMachines,
        getMachine,
        createMachine,
        updateMachine,
        listCalendarDays,
        setCalendarDay,
        deleteCalendarDay,
      });
    }),
  );
}
