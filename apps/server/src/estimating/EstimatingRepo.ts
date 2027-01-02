import {
  AlreadyExists,
  ApplyMachineStandardsResult,
  BOARD_TESTS,
  boardGradeName,
  boardTestOfName,
  boardTestOptionLabel,
  businessDate,
  CalendarDay,
  type CalendarDayClass,
  CalendarRangeResult,
  CopyMachineCalendarResult,
  cleanCombination,
  type EstimatingRpcs,
  Flute,
  Machine,
  type MachineAlternate,
  Material,
  Style,
  StyleComponent,
  type StyleComponentInput,
  StyleDetail,
  StyleRouteOp,
  type StyleRouteOpInput,
  SupplierMaterial,
  type UpdateMachineInput,
  type UpdateMaterialInput,
  type UpdateStyleInput,
  wallOfFlute,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { containsPattern } from "../customers/sqlHelpers.ts";
import { References } from "../shared/index.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import type { Payloads } from "../shared/payload.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowAs, rowsAs, rowsOf } from "../shared/rows.ts";
import { VERSION_ORDERED } from "../shared/sampleParts.ts";
import { given, oneOr, requireRecord } from "../shared/sqlParts.ts";
import { copyStyle } from "./copyStyle.ts";
import { replaceBands } from "./priceHistory.ts";
import { RouteOps } from "./RouteOps.ts";
import { columnsOf, insertRows, selectList, toColumns } from "./sqlSupport.ts";

type Sent = Payloads<typeof EstimatingRpcs>;

const fluteColumns = columnsOf(Struct.omit(Flute.fields, ["code"]));
const styleColumns = columnsOf(Struct.omit(Style.fields, ["id", "styleNo", "fluteCode"]));
const materialColumns = columnsOf(Struct.omit(Material.fields, ["id", "boardCombination"]));
const supplierMaterialColumns = columnsOf(
  Struct.pick(SupplierMaterial.fields, [
    "supplierRef",
    "currencyCode",
    "transportCost",
    "contractPrices",
    "active",
  ]),
);
const machineColumns = columnsOf(Struct.omit(Machine.fields, ["code", "alternates"]));

/** `dimsMode` and `manualDimensions` kept in step. */
const styleRow = (input: Omit<UpdateStyleInput, "id">): Record<string, unknown> => {
  const row = toColumns(input, styleColumns);
  if (input.dimsMode !== undefined) {
    row.manual_dimensions = input.dimsMode === "manual";
  } else if (input.manualDimensions !== undefined) {
    row.dims_mode = input.manualDimensions ? "manual" : "calculated";
  }
  return row;
};

/** A field left out of a step matches anything. */
const isRoute = (saved: StyleDetail["route"], steps: ReadonlyArray<StyleRouteOpInput>) =>
  saved.length === steps.length &&
  steps.every((step) => {
    const now = saved.find((s) => s.seq === step.seq);
    return (
      now !== undefined &&
      Object.entries(step).every(([key, value]) => now[key as keyof typeof step] === value)
    );
  });

const combinationColumn = (
  input: Pick<UpdateMaterialInput, "boardCombination">,
): Record<string, unknown> => {
  if (input.boardCombination === undefined) return {};
  const combination = cleanCombination(input.boardCombination);
  return { board_combination: combination === null ? null : JSON.stringify(combination) };
};

/**
 * A job's board sheet from its spec version `v`, in sixteenths, as production works it out
 * (`SHEET_COLUMNS` in production/rows.ts).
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

const readRouteOps = rowsAs(StyleRouteOp);
export const styleRouteOf = (sql: SqlClient.SqlClient, styleId: number) =>
  sql`
    SELECT seq, machine_code AS "machineCode", operation_code AS "operationCode",
           cost_centre_code AS "costCentreCode", setup_minutes AS "setupMinutes",
           run_speed::float8 AS "runSpeed", operators,
           outside_process_code AS "outsideProcessCode",
           join_condition AS "joinCondition", print_colours AS "printColours",
           hand_holes AS "handHoles", component_no AS "componentNo",
           stock_board AS "stockBoard", die_cut AS "dieCut", case_maker AS "caseMaker"
    FROM style_route_ops WHERE style_id = ${styleId} ORDER BY seq
  `.pipe(readRouteOps);

const MAX_RANGE_DAYS = 366;

const isoAddDays = (day: string, days: number): string => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const readFlutes = rowsAs(Flute);
const readStyles = rowsAs(Style);
const readComponents = rowsAs(StyleComponent);
const readMaterials = rowsAs(Material);
const readSupplierMaterials = rowsAs(SupplierMaterial);
const readMachines = rowsAs(Machine);
const readCalendarDays = rowsAs(CalendarDay);
const readIds = rowsOf({ id: Schema.Int });
const readId = rowAs(Schema.Struct({ id: Schema.Int }));
const readCurrencies = rowsOf({ currencyCode: Schema.String });
const readCount = rowAs(Schema.Struct({ n: Schema.Int }));

const isInverted = (min: number | null | undefined, max: number | null | undefined) =>
  min != null && max != null && min > max;

const rangeDays = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export class EstimatingRepo extends Context.Service<EstimatingRepo>()(
  "rl-one/estimating/EstimatingRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const routeOps = yield* RouteOps;

      const exists = (statement: Effect.Effect<ReadonlyArray<unknown>, unknown>) =>
        statement.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      const fluteSelect = sql`
        SELECT code, ${sql.literal(selectList("flutes", fluteColumns, ["takeUp"]))} FROM flutes
      `;

      const listFlutes = Effect.fn("EstimatingRepo.listFlutes")((includeInactive: boolean) =>
        sql`
          ${fluteSelect} WHERE ${includeInactive ? sql`true` : sql`active`} ORDER BY code
        `.pipe(readFlutes),
      );

      const requireFlute = (code: string) => requireRecord(sql, "Flute", ["flutes", "code"], code);

      const upsertFlute = Effect.fn("EstimatingRepo.upsertFlute")(function* (
        input: Sent["upsertFlute"],
      ) {
        if (input.opened !== undefined) {
          const [now] = yield* sql`
            ${fluteSelect} WHERE code = ${input.code} FOR UPDATE
          `.pipe(readFlutes);
          if (now) yield* refuseChanged({ entity: "Flute", key: input.code }, input, now);
        }
        const patch = toColumns(input, fluteColumns);
        const onConflict =
          input.create || Object.keys(patch).length === 0
            ? sql`DO NOTHING`
            : sql`DO UPDATE SET ${sql.update(patch)}`;
        const saved = yield* sql`
          INSERT INTO flutes ${sql.insert({ code: input.code, ...patch })}
          ON CONFLICT (code) ${onConflict}
          RETURNING code
        `.pipe(Effect.orDie);
        if (input.create && saved.length === 0) {
          return yield* new AlreadyExists({ entity: "Flute", key: input.code });
        }
        const [flute] = yield* sql`${fluteSelect} WHERE code = ${input.code}`.pipe(readFlutes);
        return flute!;
      });

      const styleSelect = sql`
        SELECT id, style_no AS "styleNo", flute_code AS "fluteCode",
               ${sql.literal(selectList("styles", styleColumns, ["minJobValue", "flatPct", "stackFactorPct"]))}
        FROM styles
      `;

      const listStyles = Effect.fn("EstimatingRepo.listStyles")((query: Sent["listStyles"]) => {
        const where = given(
          query.styleNo !== undefined && sql`style_no = ${query.styleNo}`,
          query.fluteCode !== undefined && sql`flute_code = ${query.fluteCode}`,
          !query.includeRetired && sql`live`,
        );
        return sql`${styleSelect} WHERE ${sql.and(where)} ORDER BY style_no, flute_code`.pipe(
          readStyles,
        );
      });

      const getStyle = Effect.fn("EstimatingRepo.getStyle")(function* (id: number) {
        const style = yield* sql`${styleSelect} WHERE id = ${id}`.pipe(
          readStyles,
          oneOr(notFound("Style", id)),
        );
        const route = yield* styleRouteOf(sql, id);
        const components = yield* sql`
          SELECT component_no AS "componentNo", description, quantity
          FROM style_components WHERE style_id = ${id} ORDER BY component_no
        `.pipe(readComponents);
        return new StyleDetail({ ...style, components, route });
      });

      const writeComponents = Effect.fn("EstimatingRepo.writeComponents")(function* (
        id: number,
        components: ReadonlyArray<StyleComponentInput>,
      ) {
        yield* sql`DELETE FROM style_components WHERE style_id = ${id}`;
        const rows = components.map((c, i) => ({
          style_id: id,
          component_no: i + 1,
          description: c.description.trim(),
          quantity: c.quantity,
        }));
        yield* insertRows(sql, "style_components", rows);
      });

      const writeStyleRoute = Effect.fn("EstimatingRepo.writeStyleRoute")(function* (
        id: number,
        route: ReadonlyArray<StyleRouteOpInput>,
      ) {
        const ops = yield* routeOps.resolve(route);
        const typed = new Map(route.map((op) => [op.seq, op]));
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
          const input = typed.get(op.seq);
          const costCentre =
            input?.costCentreCode === undefined
              ? (centres.get(op.machine_code) ?? null)
              : input.costCentreCode;
          yield* references.check("route.costCentreCode", "cost_centre", costCentre);
          rows.push({
            ...op,
            style_id: id,
            cost_centre_code: costCentre,
            join_condition: input?.joinCondition ?? "any",
            print_colours: input?.printColours ?? null,
            hand_holes: input?.handHoles ?? false,
            component_no: input?.componentNo ?? null,
            stock_board: input?.stockBoard ?? "any",
            die_cut: input?.dieCut ?? "any",
            case_maker: input?.caseMaker ?? "any",
          });
        }
        yield* sql`DELETE FROM style_route_ops WHERE style_id = ${id}`;
        yield* insertRows(sql, "style_route_ops", rows);
      });

      const requireFree = Effect.fn("EstimatingRepo.requireFree")(function* ({
        styleNo,
        fluteCode,
      }: Pick<Style, "styleNo" | "fluteCode">) {
        yield* requireFlute(fluteCode);
        const taken = yield* exists(sql`
          SELECT 1 FROM styles WHERE style_no = ${styleNo} AND flute_code = ${fluteCode}
        `);
        if (taken) {
          return yield* new AlreadyExists({ entity: "Style", key: `${styleNo}/${fluteCode}` });
        }
      });

      const createStyle = Effect.fn("EstimatingRepo.createStyle")(
        function* (input: Sent["createStyle"]) {
          yield* requireFree(input);
          const { id } = yield* sql`
            INSERT INTO styles ${sql.insert({
              style_no: input.styleNo,
              flute_code: input.fluteCode,
              ...styleRow(input),
            })}
            RETURNING id
          `.pipe(readId);
          if (input.components) yield* writeComponents(id, input.components);
          if (input.route) yield* writeStyleRoute(id, input.route);
          return id;
        },
        atomic(sql),
        Effect.flatMap((id) => Effect.orDie(getStyle(id))),
      );

      const lockStyle = (id: number) =>
        sql`SELECT 1 FROM styles WHERE id = ${id} FOR UPDATE`.pipe(
          Effect.orDie,
          oneOr(notFound("Style", id)),
        );

      const updateStyle = Effect.fn("EstimatingRepo.updateStyle")(
        function* (input: UpdateStyleInput) {
          yield* lockStyle(input.id);
          const patch = styleRow(input);
          if (Object.keys(patch).length > 0) {
            yield* sql`UPDATE styles SET ${sql.update(patch)} WHERE id = ${input.id}`;
          }
          if (input.components) yield* writeComponents(input.id, input.components);
          return input.id;
        },
        atomic(sql),
        Effect.flatMap(getStyle),
      );

      const cloneStyle = Effect.fn("EstimatingRepo.cloneStyle")(
        function* (input: Sent["cloneStyle"]) {
          yield* requireRecord(sql, "Style", ["styles", "id"], input.id);
          yield* requireFree(input);
          const copied = yield* copyStyle(sql, input.id, input);
          // Taken since it was looked for.
          return copied ?? (yield* Effect.die(`style ${input.styleNo}/${input.fluteCode} taken`));
        },
        atomic(sql),
        Effect.flatMap((id) => Effect.orDie(getStyle(id))),
      );

      const setStyleRoute = Effect.fn("EstimatingRepo.setStyleRoute")(
        function* (
          id: number,
          route: ReadonlyArray<StyleRouteOpInput>,
          seen?: ReadonlyArray<StyleRouteOpInput>,
        ) {
          yield* lockStyle(id);
          if (seen !== undefined) {
            const now = (yield* getStyle(id)).route;
            if (!isRoute(now, seen)) {
              // The same save sent again.
              if (isRoute(now, route)) return id;
              return yield* invalid(
                "Someone else changed this route since you opened it. Close this and open it again to see their steps.",
              );
            }
          }
          yield* writeStyleRoute(id, route);
          return id;
        },
        atomic(sql),
        Effect.flatMap(getStyle),
      );

      const materialSelect = sql`
        SELECT id, ${sql.literal(selectList("materials", materialColumns, ["lbsPerMsf"]))},
               board_combination AS "boardCombination"
        FROM materials
      `;

      const listMaterials = Effect.fn("EstimatingRepo.listMaterials")(
        (query: Sent["listMaterials"]) => {
          const pattern = containsPattern(query.search ?? "");
          const where = given(
            query.search !== undefined &&
              sql`(grade ILIKE ${pattern} OR description ILIKE ${pattern})`,
            query.fluteCode !== undefined && sql`flute_code = ${query.fluteCode}`,
            !query.includeInactive && sql`active`,
          );
          return sql`${materialSelect} WHERE ${sql.and(where)} ORDER BY grade`.pipe(readMaterials);
        },
      );

      const getMaterial = Effect.fn("EstimatingRepo.getMaterial")((id: number) =>
        sql`${materialSelect} WHERE id = ${id}`.pipe(
          readMaterials,
          oneOr(notFound("Material", id)),
        ),
      );

      const gradeTaken = (grade: string, exceptId: number) =>
        exists(
          sql`SELECT 1 FROM materials WHERE lower(grade) = lower(${grade}) AND id <> ${exceptId}`,
        );

      const createMaterial = Effect.fn("EstimatingRepo.createMaterial")(function* (
        input: Sent["createMaterial"],
      ) {
        if (input.fluteCode) yield* requireFlute(input.fluteCode);
        if (yield* gradeTaken(input.grade, 0)) {
          return yield* new AlreadyExists({ entity: "Material", key: input.grade });
        }
        // A test left out is read from the grade's name: "ECT 32 C" is 32 ECT.
        const { ect, burstLbs } = boardTestOfName(input.grade);
        const { id } = yield* sql`
          INSERT INTO materials ${sql.insert({
            ...toColumns({ ect, burstLbs, ...input }, materialColumns),
            ...combinationColumn(input),
          })} RETURNING id
        `.pipe(readId);
        return yield* getMaterial(id);
      });

      const addStandardMaterials = Effect.fn("EstimatingRepo.addStandardMaterials")(function* (
        input: Sent["addStandardMaterials"],
      ) {
        yield* requireFlute(input.fluteCode);
        const wall = wallOfFlute(input.fluteCode);
        const added: Array<Material> = [];
        for (const key of new Set(input.keys)) {
          const test = BOARD_TESTS.find((t) => t.key === key && t.wall === wall);
          if (!test) {
            return yield* invalid(
              `${key} is not a standard ${wall === "DW" ? "double" : "single"} wall grade`,
            );
          }
          const grade = boardGradeName(test, input.fluteCode);
          const [row] = yield* sql`
              INSERT INTO materials (grade, flute_code, board_type, ect, burst_lbs, description)
              VALUES (${grade}, ${input.fluteCode}, ${wall === "DW" ? "double" : "single"},
                      ${test.ect}, ${test.burstLbs}, ${boardTestOptionLabel(test)})
              ON CONFLICT (grade) DO NOTHING
              RETURNING id
            `.pipe(readIds);
          if (row) added.push(yield* getMaterial(row.id));
        }
        return added;
      }, atomic(sql));

      const updateMaterial = Effect.fn("EstimatingRepo.updateMaterial")(function* (
        input: UpdateMaterialInput,
      ) {
        yield* sql`SELECT id FROM materials WHERE id = ${input.id} FOR UPDATE`;
        const before = yield* getMaterial(input.id);
        yield* refuseChanged({ entity: "Material", key: before.grade }, input, before);
        if (input.fluteCode) yield* requireFlute(input.fluteCode);
        const renamed = input.grade !== undefined && input.grade !== before.grade;
        if (renamed && (yield* gradeTaken(input.grade, input.id))) {
          return yield* new AlreadyExists({ entity: "Material", key: input.grade });
        }
        const patch = { ...toColumns(input, materialColumns), ...combinationColumn(input) };
        if (Object.keys(patch).length === 0) return before;
        yield* sql`UPDATE materials SET ${sql.update(patch)} WHERE id = ${input.id}`;
        return yield* getMaterial(input.id);
      }, atomic(sql));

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
        (query: Sent["listSupplierMaterials"]) => {
          const where = given(
            query.materialId !== undefined && sql`sm.material_id = ${query.materialId}`,
            query.supplierCode !== undefined && sql`sm.supplier_code = ${query.supplierCode}`,
            !query.includeInactive && sql`sm.active`,
          );
          return sql`
            ${supplierMaterialSelect} WHERE ${sql.and(where)} ORDER BY m.grade, sm.supplier_code
          `.pipe(readSupplierMaterials);
        },
      );

      const getSupplierMaterial = (id: number) =>
        sql`${supplierMaterialSelect} WHERE sm.id = ${id}`.pipe(
          readSupplierMaterials,
          oneOr(notFound("SupplierMaterial", id)),
        );

      const upsertSupplierMaterial = Effect.fn("EstimatingRepo.upsertSupplierMaterial")(function* (
        input: Sent["upsertSupplierMaterial"],
      ) {
        const { bands } = input;
        for (const [i, band] of (bands ?? []).entries()) {
          if (band.toFt2 < band.fromFt2) {
            return yield* invalid(`Price band ${i + 1}: to ft² is below from ft²`);
          }
          const previous = bands?.[i - 1];
          if (previous && band.fromFt2 < previous.toFt2) {
            return yield* invalid(`Price band ${i + 1} overlaps band ${i}: bands must ascend`);
          }
        }
        return yield* Effect.gen(function* () {
          yield* getMaterial(input.materialId);
          const supplier = yield* sql`
              SELECT currency_code AS "currencyCode" FROM suppliers
              WHERE code = ${input.supplierCode}
            `.pipe(readCurrencies, oneOr(notFound("Supplier", input.supplierCode)));
          yield* references.check("currencyCode", "currency", input.currencyCode);
          const priced = yield* exists(sql`
              SELECT 1 FROM supplier_materials
              WHERE material_id = ${input.materialId} AND supplier_code = ${input.supplierCode}
            `);
          if (input.create && priced) {
            return yield* invalid(
              `${input.supplierCode} already has a price for this grade: open it to change it`,
            );
          }
          const patch = toColumns(input, supplierMaterialColumns);
          const onConflict =
            Object.keys(patch).length === 0
              ? sql`DO UPDATE SET material_id = EXCLUDED.material_id`
              : sql`DO UPDATE SET ${sql.update(patch)}`;
          const { id } = yield* sql`
                INSERT INTO supplier_materials ${sql.insert({
                  material_id: input.materialId,
                  supplier_code: input.supplierCode,
                  // A supplier prices in its own currency unless told otherwise.
                  currency_code: supplier.currencyCode,
                  ...patch,
                })}
                ON CONFLICT (material_id, supplier_code) ${onConflict}
                RETURNING id
              `.pipe(readId);
          if (bands) {
            // Keeps the old and new bands in the price history when they change.
            yield* replaceBands(sql, {
              supplierMaterialId: id,
              bands,
              reason: input.reason ?? "",
            });
          }
          return id;
        }).pipe(
          atomic(sql),
          Effect.flatMap((id) => Effect.orDie(getSupplierMaterial(id))),
        );
      });

      /** Refused while a spec version uses it, as its board or a laminated inner sleeve's. */
      const deleteSupplierMaterial = Effect.fn("EstimatingRepo.deleteSupplierMaterial")(function* (
        id: number,
      ) {
        const found = yield* getSupplierMaterial(id);
        const { n } = yield* sql`
            SELECT count(DISTINCT v.spec_id)::int AS n FROM spec_versions v
            WHERE v.supplier_material_id = ${id} OR v.inner_supplier_material_id = ${id}
          `.pipe(readCount);
        if (n > 0) {
          return yield* invalidState(
            "SupplierMaterial",
            id,
            `${found.supplierCode}'s price for ${found.grade} is used by ${n} item${n === 1 ? "" : "s"}; make it inactive instead`,
          );
        }
        yield* sql`DELETE FROM supplier_materials WHERE id = ${id}`.pipe(Effect.orDie);
      });

      const machineSelect = sql`
        SELECT code,
               ${sql.literal(
                 selectList("machines", machineColumns, [
                   "runSpeed",
                   "hoursPerDay",
                   "labourRate",
                   "variableRate",
                   "fixedRate",
                   "minOrderPenalty",
                   "boardWastePct",
                   "minBoardFt2",
                 ]),
               )},
               coalesce((SELECT json_agg(json_build_object(
                                  'machineCode', a.alternate_code,
                                  'minSheetWidth16ths', a.min_width_16ths,
                                  'maxSheetWidth16ths', a.max_width_16ths) ORDER BY a.position)
                         FROM machine_alternates a WHERE a.machine_code = machines.code),
                        '[]'::json) AS alternates
        FROM machines
      `;

      const listMachines = Effect.fn("EstimatingRepo.listMachines")(
        (query: Sent["listMachines"]) => {
          const where = given(
            !query.includeInactive && sql`active`,
            query.capability !== undefined && sql`${query.capability} = ANY (capabilities)`,
            query.planningResourcesOnly && sql`is_planning_resource`,
          );
          return sql`${machineSelect} WHERE ${sql.and(where)} ORDER BY code`.pipe(readMachines);
        },
      );

      const getMachine = Effect.fn("EstimatingRepo.getMachine")((code: string) =>
        sql`${machineSelect} WHERE code = ${code}`.pipe(
          readMachines,
          oneOr(notFound("Machine", code)),
        ),
      );
      const requireMachine = (code: string | undefined) =>
        code === undefined ? Effect.void : getMachine(code);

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
            return yield* invalid("A machine cannot be its own planning resource");
          }
          yield* getMachine(resource);
        }
        const size = { ...before, ...input };
        const limits = [
          ["sheet width", size.minSheetWidth16ths, size.maxSheetWidth16ths],
          ["sheet length", size.minSheetLength16ths, size.maxSheetLength16ths],
          ["panel", size.minPanel16ths, size.maxPanel16ths],
          ["chop", size.minChop16ths, size.maxChop16ths],
        ] as const;
        for (const [name, min, max] of limits) {
          if (isInverted(min, max)) {
            return yield* invalid(`The smallest ${name} is larger than the largest`);
          }
        }
        const { alternates } = input;
        const seen = new Set<string>();
        for (const alt of alternates ?? []) {
          if (alt.machineCode === code) {
            return yield* invalid("A machine cannot be its own alternate");
          }
          if (seen.has(alt.machineCode)) {
            return yield* invalid(`${alt.machineCode} is listed twice as an alternate`);
          }
          seen.add(alt.machineCode);
          if (isInverted(alt.minSheetWidth16ths, alt.maxSheetWidth16ths)) {
            return yield* invalid(
              `The smallest board width for ${alt.machineCode} is larger than the largest`,
            );
          }
          yield* getMachine(alt.machineCode);
        }
        const patch = toColumns(input, machineColumns);
        if (input.capabilities) patch.capabilities = [...new Set(input.capabilities)];
        return { patch, alternates };
      });

      const saveAlternates = (code: string, alternates: ReadonlyArray<MachineAlternate>) =>
        Effect.gen(function* () {
          yield* sql`DELETE FROM machine_alternates WHERE machine_code = ${code}`;
          const rows = alternates.map((alt, i) => ({
            machine_code: code,
            position: i + 1,
            alternate_code: alt.machineCode,
            min_width_16ths: alt.minSheetWidth16ths,
            max_width_16ths: alt.maxSheetWidth16ths,
          }));
          yield* insertRows(sql, "machine_alternates", rows);
        }).pipe(Effect.orDie);

      const createMachine = Effect.fn("EstimatingRepo.createMachine")(function* (
        input: Sent["createMachine"],
      ) {
        const taken = yield* exists(sql`SELECT 1 FROM machines WHERE code = ${input.code}`);
        if (taken) return yield* new AlreadyExists({ entity: "Machine", key: input.code });
        const { patch, alternates } = yield* machinePatch(input.code, input);
        yield* Effect.gen(function* () {
          yield* sql`INSERT INTO machines ${sql.insert({ code: input.code, ...patch })}`;
          if (alternates !== undefined) yield* saveAlternates(input.code, alternates);
        }).pipe(atomic(sql));
        return yield* getMachine(input.code);
      });

      const updateMachine = Effect.fn("EstimatingRepo.updateMachine")(function* (
        input: UpdateMachineInput,
      ) {
        yield* sql`SELECT code FROM machines WHERE code = ${input.code} FOR UPDATE`;
        const before = yield* getMachine(input.code);
        yield* refuseChanged({ entity: "Machine", key: input.code }, input, before);
        const { patch, alternates } = yield* machinePatch(input.code, input, before);
        if (Object.keys(patch).length > 0) {
          yield* sql`UPDATE machines SET ${sql.update(patch)} WHERE code = ${input.code}`;
        }
        if (alternates !== undefined) yield* saveAlternates(input.code, alternates);
        return yield* getMachine(input.code);
      }, atomic(sql));

      const calendarSelect = sql`
        SELECT id, machine_code AS "machineCode", day::text AS day, hours::float8 AS hours,
               catch_up AS "catchUp", day_class AS "dayClass", note
        FROM calendar_days
      `;

      const listCalendarDays = Effect.fn("EstimatingRepo.listCalendarDays")(function* (
        query: Sent["listCalendarDays"],
      ) {
        yield* requireMachine(query.machineCode);
        const owner =
          query.machineCode === undefined
            ? query.everyMachine
              ? sql`true`
              : sql`machine_code IS NULL`
            : query.includePlant
              ? sql`(machine_code = ${query.machineCode} OR machine_code IS NULL)`
              : sql`machine_code = ${query.machineCode}`;
        const where = given(
          owner,
          query.from !== undefined && sql`day >= ${query.from}::date`,
          query.to !== undefined && sql`day <= ${query.to}::date`,
        );
        return yield* sql`
          ${calendarSelect} WHERE ${sql.and(where)} ORDER BY day, machine_code NULLS FIRST
        `.pipe(readCalendarDays);
      });

      const classOf = Effect.fn("EstimatingRepo.classOf")(function* (
        input: Pick<Sent["setCalendarDay"], "hours" | "catchUp" | "dayClass">,
      ) {
        const catchUp = input.catchUp ?? false;
        if (catchUp && input.hours <= 0) return yield* invalid("A catch-up day needs hours");
        if (input.dayClass !== undefined && catchUp && input.dayClass !== "catch_up") {
          return yield* invalid(`A ${input.dayClass} day cannot also be a catch-up day`);
        }
        const dayClass: CalendarDayClass =
          input.dayClass ?? (input.hours <= 0 ? "closed" : catchUp ? "catch_up" : "normal");
        const closed = dayClass === "closed" || dayClass === "holiday";
        if (closed && input.hours > 0) {
          return yield* invalid(
            `A ${dayClass === "holiday" ? "holiday" : "closed day"} has no hours`,
          );
        }
        if (!closed && input.hours <= 0) {
          return yield* invalid(
            `A ${dayClass === "catch_up" ? "catch-up" : dayClass} day needs hours`,
          );
        }
        return dayClass;
      });

      const checkRange = Effect.fnUntraced(function* (from: string, to: string) {
        const days = rangeDays(from, to);
        if (days < 0) return yield* invalid("The range ends before it starts");
        if (days >= MAX_RANGE_DAYS) {
          return yield* invalid("Set at most a year (366 days) at once");
        }
        return days;
      });

      /** A day already there keeps its note unless another is given. */
      const writeDays = (
        input: Pick<Sent["setCalendarDay"], "machineCode" | "hours" | "note">,
        dayClass: CalendarDayClass,
        days: ReadonlyArray<string>,
      ) => sql`
          INSERT INTO calendar_days (machine_code, day, hours, catch_up, day_class, note)
          SELECT ${input.machineCode ?? null}, d::date, ${input.hours}, ${dayClass === "catch_up"},
                 ${dayClass}, ${input.note ?? ""}
          FROM unnest(${days}::text[]) AS d
          ON CONFLICT ((coalesce(machine_code, '')), day) DO UPDATE
            SET hours = EXCLUDED.hours, catch_up = EXCLUDED.catch_up,
                day_class = EXCLUDED.day_class,
                note = CASE WHEN ${input.note === undefined} THEN calendar_days.note
                            ELSE EXCLUDED.note END
        `;

      const setCalendarDays = Effect.fn("EstimatingRepo.setCalendarDays")(function* (
        input: Sent["setCalendarDays"],
      ) {
        yield* requireMachine(input.machineCode);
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
        yield* writeDays(input, dayClass, days).pipe(Effect.orDie);
        return new CalendarRangeResult({ days: days.length });
      });

      const clearCalendarDays = Effect.fn("EstimatingRepo.clearCalendarDays")(function* (
        input: Sent["clearCalendarDays"],
      ) {
        yield* requireMachine(input.machineCode);
        yield* checkRange(input.from, input.to);
        const owner =
          input.machineCode === undefined
            ? sql`machine_code IS NULL`
            : sql`machine_code = ${input.machineCode}`;
        const deleted = yield* sql`
          DELETE FROM calendar_days
          WHERE ${owner} AND day BETWEEN ${input.from}::date AND ${input.to}::date
          RETURNING id
        `.pipe(readIds);
        return new CalendarRangeResult({ days: deleted.length });
      });

      const copyMachineCalendar = Effect.fn("EstimatingRepo.copyMachineCalendar")(function* (
        input: Sent["copyMachineCalendar"],
      ) {
        yield* getMachine(input.machineCode);
        const from = input.from ?? businessDate();
        const withWeek = input.includeWorkingWeek ?? true;
        return yield* Effect.gen(function* () {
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
        }).pipe(atomic(sql));
      });

      const applyMachineStandards = Effect.fn("EstimatingRepo.applyMachineStandards")(function* (
        code: string,
      ) {
        const machine = yield* getMachine(code);
        return yield* Effect.gen(function* () {
          // Only routes that can still change (docs/departures.md, "An item is edited in place").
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
          // The crew takes the extra operators when the job's sheet calls for them.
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
                LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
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
        }).pipe(atomic(sql));
      });

      const setCalendarDay = Effect.fn("EstimatingRepo.setCalendarDay")(function* (
        input: Sent["setCalendarDay"],
      ) {
        yield* requireMachine(input.machineCode);
        const dayClass = yield* classOf(input);
        const { id } = yield* sql`
          ${writeDays(input, dayClass, [input.day])} RETURNING id
        `.pipe(readId);
        const [day] = yield* sql`${calendarSelect} WHERE id = ${id}`.pipe(readCalendarDays);
        return day!;
      });

      const deleteCalendarDay = Effect.fn("EstimatingRepo.deleteCalendarDay")(function* (
        id: number,
      ) {
        yield* sql`DELETE FROM calendar_days WHERE id = ${id} RETURNING id`.pipe(
          readIds,
          oneOr(notFound("CalendarDay", id)),
        );
      });

      return {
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
      };
    }),
  },
) {
  static readonly layer = Layer.effect(EstimatingRepo, EstimatingRepo.make);
}
