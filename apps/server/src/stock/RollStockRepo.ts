import {
  AlreadyExists,
  bestRollFit,
  type CurrentUser,
  convertPrice,
  DEFAULT_TRUCK_ROLLS,
  type InvalidState,
  IsoDate,
  linFtToLbs,
  NotFound,
  type PriceCurrency,
  type PurchaseOrder,
  proposeTruck,
  type RaiseRollStockOrderInput,
  RollGrade,
  RollGradeWidth,
  RollJobDemand,
  RollOnHand,
  RollOrderLine,
  RollOrderProposal,
  RollStock,
  RollSupplierRule,
  RollWidthStock,
  rollFigures,
  roundPrice,
  type SetRollSupplierRuleInput,
  UnknownReference,
  type UpsertRollGradeInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { PIECES_PER_BOX } from "../production/pieces.ts";
import {
  ORDER_SHEET_LENGTH,
  ORDER_SHEET_WIDTH,
  PRESS_PER_ORDER_SHEET,
  WORKS_ORDER_JOINS,
} from "../production/rows.ts";
import { buyingRates, supplierCurrency } from "../purchasing/buyingRate.ts";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { rollHolds } from "./jobRolls.ts";
import { StockRepo } from "./StockRepo.ts";

/**
 * Roll stock (Trello card 72, docs/roll-stock.md): the roll grades and the conversions they drive,
 * each roll supplier's truck, the rolls in stock, the job demand on them and the truck to order.
 */

const GradeRow = Schema.Struct({
  id: Schema.Int,
  code: Schema.String,
  description: Schema.String,
  lbPerMsf: Schema.Number,
  caliperPt: Schema.NullOr(Schema.Number),
  directional: Schema.Boolean,
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  active: Schema.Boolean,
  rollParts: Schema.Int,
  widths: Schema.Array(
    Schema.Struct({ widthIn: Schema.Number, minRolls: Schema.Int, rollLbs: Schema.Number }),
  ),
});
const RuleRow = Schema.Struct({
  supplierCode: Schema.String,
  supplierName: Schema.String,
  currencyCode: Schema.String,
  minRolls: Schema.NullOr(Schema.Int),
  maxRolls: Schema.NullOr(Schema.Int),
  maxLbs: Schema.NullOr(Schema.Number),
  widths: Schema.Array(Schema.String),
});
const RollRow = Schema.Struct({
  palletId: Schema.Int,
  partId: Schema.Int,
  partNo: Schema.String,
  grade: Schema.String,
  widthIn: Schema.Number,
  lbPerMsf: Schema.Number,
  lbs: Schema.Number,
  locationCode: Schema.NullOr(Schema.String),
  receivedOn: IsoDate,
  worksOrderNo: Schema.NullOr(Schema.Int),
});
const PartRow = Schema.Struct({
  id: Schema.Int,
  partNo: Schema.String,
  grade: Schema.String,
  widthIn: Schema.Number,
  lbPerMsf: Schema.Number,
  active: Schema.Boolean,
  onOrderLbs: Schema.Number,
  usedLbs: Schema.Number,
  lastPricePerTon: Schema.NullOr(Schema.Number),
  /** The currency of the PO it was paid on, and that PO's own rate. */
  lastPriceCurrency: Schema.NullOr(Schema.String),
  lastPriceRate: Schema.NullOr(Schema.Number),
});
const JobRow = Schema.Struct({
  woNo: Schema.Int,
  status: Schema.String,
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  description: Schema.String,
  dueOn: Schema.NullOr(IsoDate),
  gradeId: Schema.Int,
  sheetWidth16ths: Schema.NullOr(Schema.Number),
  sheetLength16ths: Schema.NullOr(Schema.Number),
  sheets: Schema.Number,
  issuedLbs: Schema.Number,
});
const IdRow = Schema.Struct({ id: Schema.Int });
const decodeGrades = Schema.decodeUnknownEffect(Schema.Array(GradeRow));
const decodeRules = Schema.decodeUnknownEffect(Schema.Array(RuleRow));
const decodeRolls = Schema.decodeUnknownEffect(Schema.Array(RollRow));
const decodeParts = Schema.decodeUnknownEffect(Schema.Array(PartRow));
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(JobRow));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(IdRow));
const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, code: Schema.String })),
);

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r1 = (v: number) => Math.round(v * 10) / 10;
/** A grade and width as one key: grades match without regard to case. */
const keyOf = (grade: string, widthIn: number) => `${grade.trim().toLowerCase()}|${r3(widthIn)}`;
const widthText = (inches: number) => `${r3(inches)}"`;
const intText = (v: number) => Math.round(v).toLocaleString("en-CA");

/** How long back the top-up looks at what each width was used for. */
const USAGE_DAYS = 90;

const GRADES_SQL = `
  SELECT g.id, g.code, g.description, g.lb_per_msf::float8 AS "lbPerMsf",
         g.caliper_pt::float8 AS "caliperPt", g.directional,
         g.supplier_code AS "supplierCode", su.name AS "supplierName", g.active,
         (SELECT count(*)::int FROM parts rp
          WHERE rp.kind = 'roll' AND lower(rp.roll_grade) = lower(g.code)) AS "rollParts",
         coalesce((SELECT json_agg(json_build_object(
                     'widthIn', gw.width_in::float8, 'minRolls', gw.min_rolls,
                     'rollLbs', gw.roll_lbs::float8) ORDER BY gw.width_in)
                   FROM roll_grade_widths gw WHERE gw.grade_id = g.id), '[]') AS widths
  FROM roll_grades g
  LEFT JOIN suppliers su ON su.code = g.supplier_code`;

const toGrade = (row: typeof GradeRow.Type) =>
  new RollGrade({ ...row, widths: row.widths.map((w) => new RollGradeWidth(w)) });

/** What open jobs' plans hold for each job: its pounds, and the rolls they are on. */
type HeldByJob = ReadonlyMap<
  number,
  { readonly lbs: number; readonly rolls: ReadonlyArray<string> }
>;

/**
 * Each job's demand on its grade's best roll width, from rows already read. The jobs are read
 * after the grades, so a job on a grade added in between is left for the next read.
 */
export const jobDemandOf = (
  jobs: ReadonlyArray<typeof JobRow.Type>,
  grades: ReadonlyArray<RollGrade>,
  held: HeldByJob,
): ReadonlyArray<RollJobDemand> => {
  const byId = new Map(grades.map((g) => [g.id, g]));
  return jobs.flatMap((row) => {
    const grade = byId.get(row.gradeId);
    if (!grade) return [];
    const sheetWidthIn = row.sheetWidth16ths ? row.sheetWidth16ths / 16 : null;
    const sheetLengthIn = row.sheetLength16ths ? row.sheetLength16ths / 16 : null;
    const widthsIn = grade.widths.map((w) => w.widthIn);
    const fit =
      sheetWidthIn && sheetLengthIn
        ? bestRollFit({
            sheetWidthIn,
            sheetLengthIn,
            sheets: row.sheets,
            widthsIn,
            directional: grade.directional,
          })
        : null;
    const problem =
      sheetWidthIn === null || sheetLengthIn === null
        ? ("no_sheet_size" as const)
        : widthsIn.length === 0
          ? ("no_widths" as const)
          : fit === null
            ? ("does_not_fit" as const)
            : null;
    const lbs = fit ? linFtToLbs(fit.linFt, fit.widthIn, grade.lbPerMsf) : null;
    // Feet held on a roll for the job count there, not again as demand.
    const hold = held.get(row.woNo);
    const heldLbs = hold?.lbs ?? 0;
    const remainingLbs = lbs === null ? 0 : Math.max(0, lbs - row.issuedLbs - heldLbs);
    return [
      new RollJobDemand({
        woNo: row.woNo,
        status: row.status,
        customerName: row.customerName,
        partNo: row.partNo,
        description: row.description,
        dueOn: row.dueOn,
        grade: grade.code,
        directional: grade.directional,
        sheetWidthIn,
        sheetLengthIn,
        sheets: Math.round(row.sheets),
        widthIn: fit?.widthIn ?? null,
        across: fit?.across ?? null,
        turned: fit?.turned ?? false,
        linFt: fit ? r1(fit.linFt) : null,
        sqFt: fit ? r1(fit.sqFt) : null,
        wastePct: fit ? r3(fit.wastePct) : null,
        lbs: lbs === null ? null : r1(lbs),
        issuedLbs: r1(row.issuedLbs),
        heldLbs: r1(heldLbs),
        plannedRolls: hold?.rolls ?? [],
        remainingLbs: r1(remainingLbs),
        remainingLinFt: fit ? r1(rollFigures(remainingLbs, fit.widthIn, grade.lbPerMsf).linFt) : 0,
        problem,
      }),
    ];
  });
};

export class RollStockRepo extends Context.Service<
  RollStockRepo,
  {
    readonly grades: () => Effect.Effect<ReadonlyArray<RollGrade>>;
    readonly upsertGrade: (
      input: UpsertRollGradeInput,
    ) => Effect.Effect<RollGrade, NotFound | AlreadyExists | UnknownReference | ValidationFailed>;
    readonly deleteGrade: (id: number) => Effect.Effect<void, NotFound>;
    readonly rules: () => Effect.Effect<ReadonlyArray<RollSupplierRule>>;
    readonly setRule: (
      input: SetRollSupplierRuleInput,
    ) => Effect.Effect<RollSupplierRule, UnknownReference | ValidationFailed>;
    readonly stock: () => Effect.Effect<RollStock>;
    readonly jobDemand: () => Effect.Effect<ReadonlyArray<RollJobDemand>>;
    readonly toOrder: (input: {
      readonly supplierCode?: string;
      readonly showCosts: boolean;
    }) => Effect.Effect<ReadonlyArray<RollOrderProposal>>;
    /** Grade widths short now: below their minimum, or demand over stock (the dashboard). */
    readonly countToOrder: () => Effect.Effect<number>;
    readonly raise: (
      input: RaiseRollStockOrderInput,
    ) => Effect.Effect<
      PurchaseOrder,
      NotFound | UnknownReference | InvalidState | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/stock/RollStockRepo") {
  static readonly layer = Layer.effect(
    RollStockRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const stockRepo = yield* StockRepo;
      const purchasing = yield* PurchasingRepo;

      const grades = () =>
        sql.unsafe(`${GRADES_SQL} ORDER BY lower(g.code)`).pipe(
          Effect.flatMap(decodeGrades),
          Effect.orDie,
          Effect.map((rows) => rows.map(toGrade)),
        );

      const gradeById = (id: number) =>
        sql`${sql.literal(GRADES_SQL)} WHERE g.id = ${id}`.pipe(
          Effect.flatMap(decodeGrades),
          Effect.orDie,
          Effect.flatMap(([row]) =>
            row
              ? Effect.succeed(toGrade(row))
              : Effect.fail(new NotFound({ entity: "RollGrade", key: String(id) })),
          ),
        );

      const upsertGrade = Effect.fn("RollStockRepo.upsertGrade")(
        function* (input: UpsertRollGradeInput) {
          const old =
            input.id === undefined
              ? undefined
              : (yield* sql`
                  SELECT id, code FROM roll_grades WHERE id = ${input.id} FOR UPDATE
                `.pipe(Effect.flatMap(decodeCodes)))[0];
          if (input.id !== undefined && !old) {
            return yield* new NotFound({ entity: "RollGrade", key: String(input.id) });
          }
          const code = (input.code ?? old?.code ?? "").trim();
          if (code === "" || (!old && input.lbPerMsf === undefined)) {
            return yield* new ValidationFailed({
              message: "A roll grade needs its code and basis weight",
            });
          }
          const widths = input.widths;
          if (widths) {
            const seen = new Set<number>();
            for (const w of widths) {
              const k = r3(w.widthIn);
              if (seen.has(k)) {
                return yield* new ValidationFailed({
                  message: `Width ${widthText(k)} is listed twice`,
                });
              }
              seen.add(k);
            }
          }
          if (input.supplierCode != null) {
            const found =
              yield* sql`SELECT 1 AS id FROM suppliers WHERE code = ${input.supplierCode}`.pipe(
                Effect.flatMap(decodeIds),
              );
            if (found.length === 0) {
              return yield* new UnknownReference({
                field: "supplierCode",
                value: input.supplierCode,
              });
            }
          }
          const clash = yield* sql`
            SELECT id FROM roll_grades
            WHERE lower(code) = lower(${code}) AND id IS DISTINCT FROM ${input.id ?? null}
          `.pipe(Effect.flatMap(decodeIds));
          if (clash.length > 0) return yield* new AlreadyExists({ entity: "RollGrade", key: code });

          let id: number;
          if (!old) {
            const [row] = yield* sql`
              INSERT INTO roll_grades ${sql.insert({
                code,
                description: input.description?.trim() ?? "",
                lb_per_msf: input.lbPerMsf!,
                caliper_pt: input.caliperPt ?? null,
                directional: input.directional ?? false,
                supplier_code: input.supplierCode ?? null,
                active: input.active ?? true,
              })}
              RETURNING id
            `.pipe(Effect.flatMap(decodeIds));
            id = row!.id;
          } else {
            id = old.id;
            yield* sql`
              UPDATE roll_grades SET ${sql.update({
                code,
                ...(input.lbPerMsf === undefined ? {} : { lb_per_msf: input.lbPerMsf }),
                ...(input.description === undefined
                  ? {}
                  : { description: input.description.trim() }),
                ...(input.caliperPt === undefined ? {} : { caliper_pt: input.caliperPt }),
                ...(input.directional === undefined ? {} : { directional: input.directional }),
                ...(input.supplierCode === undefined ? {} : { supplier_code: input.supplierCode }),
                ...(input.active === undefined ? {} : { active: input.active }),
              })}, updated_at = now()
              WHERE id = ${id}
            `;
            if (old.code !== code) {
              // A renamed grade keeps its roll parts.
              yield* sql`
                UPDATE parts SET roll_grade = ${code}
                WHERE kind = 'roll' AND lower(roll_grade) = lower(${old.code})
              `;
            }
          }
          // The grade's basis weight is what every roll of it converts at.
          yield* sql`
            UPDATE parts SET lb_per_msf = g.lb_per_msf
            FROM roll_grades g
            WHERE g.id = ${id} AND parts.kind = 'roll' AND lower(parts.roll_grade) = lower(g.code)
              AND parts.lb_per_msf IS DISTINCT FROM g.lb_per_msf
          `;
          if (widths) {
            yield* sql`DELETE FROM roll_grade_widths WHERE grade_id = ${id}`;
            for (const w of widths) {
              yield* sql`
                INSERT INTO roll_grade_widths ${sql.insert({
                  grade_id: id,
                  width_in: r3(w.widthIn),
                  min_rolls: w.minRolls,
                  roll_lbs: r1(w.rollLbs),
                })}
              `;
            }
          }
          return yield* gradeById(id);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
        Effect.catchTag("SchemaError", Effect.die),
      );

      const deleteGrade = Effect.fn("RollStockRepo.deleteGrade")(function* (id: number) {
        const rows = yield* sql`DELETE FROM roll_grades WHERE id = ${id} RETURNING id`.pipe(
          Effect.flatMap(decodeIds),
          Effect.orDie,
        );
        if (rows.length === 0) return yield* new NotFound({ entity: "RollGrade", key: String(id) });
      });

      /** Suppliers with a rule, or named on a grade. */
      const ruleRows = (supplierCode?: string) =>
        sql`
          SELECT su.code AS "supplierCode", su.name AS "supplierName",
                 su.currency_code AS "currencyCode",
                 r.min_rolls AS "minRolls", r.max_rolls AS "maxRolls", r.max_lbs::float8 AS "maxLbs",
                 coalesce((SELECT array_agg(g.code || ' ' || trim_scale(gw.width_in)::text || '"'
                                            ORDER BY lower(g.code), gw.width_in)
                           FROM roll_grades g JOIN roll_grade_widths gw ON gw.grade_id = g.id
                           WHERE g.supplier_code = su.code AND g.active), '{}') AS widths
          FROM suppliers su
          LEFT JOIN roll_supplier_rules r ON r.supplier_code = su.code
          WHERE (r.supplier_code IS NOT NULL
                 OR EXISTS (SELECT 1 FROM roll_grades g WHERE g.supplier_code = su.code))
            ${supplierCode === undefined ? sql`` : sql`AND su.code = ${supplierCode}`}
          ORDER BY su.name, su.code
        `.pipe(Effect.flatMap(decodeRules), Effect.orDie);

      const toRule = (row: typeof RuleRow.Type) =>
        new RollSupplierRule({
          supplierCode: row.supplierCode,
          supplierName: row.supplierName,
          minRolls: row.minRolls ?? DEFAULT_TRUCK_ROLLS,
          maxRolls: row.maxRolls,
          maxLbs: row.maxLbs,
          saved: row.minRolls !== null,
          widths: row.widths,
        });

      const rules = () => ruleRows().pipe(Effect.map((rows) => rows.map(toRule)));

      const setRule = Effect.fn("RollStockRepo.setRule")(
        function* (input: SetRollSupplierRuleInput) {
          if (input.maxRolls != null && input.maxRolls < input.minRolls) {
            return yield* new ValidationFailed({
              message: "The most rolls a truck takes cannot be less than a full truck",
            });
          }
          const found =
            yield* sql`SELECT 1 AS id FROM suppliers WHERE code = ${input.supplierCode}`.pipe(
              Effect.flatMap(decodeIds),
            );
          if (found.length === 0) {
            return yield* new UnknownReference({
              field: "supplierCode",
              value: input.supplierCode,
            });
          }
          yield* sql`
            INSERT INTO roll_supplier_rules ${sql.insert({
              supplier_code: input.supplierCode,
              min_rolls: input.minRolls,
              max_rolls: input.maxRolls ?? null,
              max_lbs: input.maxLbs ?? null,
            })}
            ON CONFLICT (supplier_code) DO UPDATE SET
              min_rolls = EXCLUDED.min_rolls, max_rolls = EXCLUDED.max_rolls,
              max_lbs = EXCLUDED.max_lbs, updated_at = now()
          `;
          const [row] = yield* ruleRows(input.supplierCode);
          return toRule(row!);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
        Effect.catchTag("SchemaError", Effect.die),
      );

      const rollParts = () =>
        sql`
          SELECT p.id, p.part_no AS "partNo", coalesce(p.roll_grade, '') AS grade,
                 p.roll_width_in::float8 AS "widthIn", p.lb_per_msf::float8 AS "lbPerMsf",
                 p.active,
                 (SELECT coalesce(sum(greatest(ol.quantity - ol.received_qty, 0)), 0)
                  FROM purchase_order_lines ol
                  WHERE ol.part_id = p.id AND ol.status IN ('open', 'part_received'))::float8
                   AS "onOrderLbs",
                 (SELECT coalesce(sum(mi.quantity), 0) FROM material_issues mi
                  WHERE mi.part_id = p.id
                    AND mi.issued_at >= now() - make_interval(days => ${USAGE_DAYS}))::float8
                   AS "usedLbs",
                 last.price::float8 AS "lastPricePerTon",
                 last.currency_code AS "lastPriceCurrency",
                 last.exchange_rate::float8 AS "lastPriceRate"
          FROM parts p
          -- The newest line's price and its PO's currency. Aggregated, not ORDER BY ol.id DESC
          -- LIMIT 1: for that Postgres can walk every purchase order line backwards for each
          -- roll that was never ordered.
          LEFT JOIN LATERAL (
            SELECT (array_agg(ol.price ORDER BY ol.id DESC))[1] AS price,
                   (array_agg(po.currency_code ORDER BY ol.id DESC))[1] AS currency_code,
                   (array_agg(po.exchange_rate ORDER BY ol.id DESC))[1] AS exchange_rate
            FROM purchase_order_lines ol JOIN purchase_orders po ON po.po_no = ol.po_no
            WHERE ol.part_id = p.id AND ol.price_basis = 'per_ton' AND ol.status <> 'cancelled'
          ) last ON true
          WHERE p.kind = 'roll'
          ORDER BY p.active DESC, p.id
        `.pipe(Effect.flatMap(decodeParts), Effect.orDie);

      /**
       * The last price paid for a roll, in the currency of the PO it is wanted for: what was paid
       * came to at its own PO's rate, at today's. Null when it was never bought, or there is no
       * rate.
       */
      const lastPriceIn = (
        part: typeof PartRow.Type | null | undefined,
        currencyCode: string,
        rates: (currencyCode: string) => PriceCurrency,
      ) => {
        if (part?.lastPricePerTon == null || part.lastPriceCurrency === null) return null;
        const today = rates(part.lastPriceCurrency);
        const paid = { ...today, exchangeRate: part.lastPriceRate ?? today.exchangeRate };
        const price = convertPrice(part.lastPricePerTon, paid, rates(currencyCode));
        return price === null ? null : roundPrice(price);
      };

      const rollsOnHand = () =>
        sql`
          SELECT pl.id AS "palletId", p.id AS "partId", p.part_no AS "partNo",
                 coalesce(p.roll_grade, '') AS grade, p.roll_width_in::float8 AS "widthIn",
                 p.lb_per_msf::float8 AS "lbPerMsf", pl.quantity::float8 AS lbs,
                 pl.location_code AS "locationCode",
                 (pl.created_at AT TIME ZONE 'America/Vancouver')::date::text AS "receivedOn",
                 pl.works_order_no AS "worksOrderNo"
          FROM pallets pl JOIN parts p ON p.id = pl.part_id
          WHERE p.kind = 'roll' AND pl.quantity > 0
          ORDER BY lower(coalesce(p.roll_grade, '')), p.roll_width_in, pl.created_at, pl.id
        `.pipe(Effect.flatMap(decodeRolls), Effect.orDie);

      /** Feet held on rolls by open jobs' plans (card 99), per roll and per job. */
      const holds = () =>
        rollHolds(sql).pipe(
          Effect.map((byPallet) => {
            const byJob = new Map<number, { lbs: number; rolls: Array<string> }>();
            for (const [palletId, list] of byPallet) {
              for (const h of list) {
                const job = byJob.get(h.woNo) ?? { lbs: 0, rolls: [] };
                job.lbs += h.lbs;
                job.rolls.push(`#${palletId} ${widthText(h.widthIn)}`);
                byJob.set(h.woNo, job);
              }
            }
            return { byPallet, byJob };
          }),
        );

      /** Open jobs on board of an active roll grade, soonest due first. */
      const demandJobs = () =>
        sql
          .unsafe(`
            SELECT w.wo_no AS "woNo", w.status, c.name AS "customerName", p.part_no AS "partNo",
                   coalesce(nullif(l.description, ''), nullif(p.description, ''),
                            v.description, '') AS description,
                   w.due_on::text AS "dueOn", g.id AS "gradeId",
                   ${ORDER_SHEET_WIDTH}::float8 AS "sheetWidth16ths",
                   ${ORDER_SHEET_LENGTH}::float8 AS "sheetLength16ths",
                   ceil(w.quantity * ${PIECES_PER_BOX}
                        / (greatest(coalesce(v.number_out_deckle, 1)
                                    * coalesce(v.number_out_chop, 1), 1)
                           * ${PRESS_PER_ORDER_SHEET}))::float8 AS sheets,
                   (SELECT coalesce(sum(mi.quantity), 0) FROM material_issues mi
                    JOIN parts ip ON ip.id = mi.part_id
                    WHERE mi.wo_no = w.wo_no AND ip.kind = 'roll'
                      AND lower(ip.roll_grade) = lower(g.code))::float8 AS "issuedLbs"
            FROM works_orders w ${WORKS_ORDER_JOINS}
            LEFT JOIN supplier_materials rsm ON rsm.id = v.supplier_material_id
            LEFT JOIN materials rmm ON rmm.id = rsm.material_id
            LEFT JOIN parts rsp ON rsp.id = v.stock_board_part_id
            LEFT JOIN materials rsg ON rsg.id = rsp.material_id
            JOIN roll_grades g ON g.active
              AND lower(g.code) = lower(coalesce(rmm.grade, rsg.grade, rsp.roll_grade))
            WHERE w.status IN ('open', 'in_progress') AND v.id IS NOT NULL AND NOT v.bought_in
            ORDER BY w.due_on NULLS LAST, w.wo_no
          `)
          .pipe(Effect.flatMap(decodeJobs), Effect.orDie);

      const jobDemand = Effect.fn("RollStockRepo.jobDemand")(function* () {
        const all = yield* grades();
        const { byJob } = yield* holds();
        return jobDemandOf(yield* demandJobs(), all, byJob);
      });

      /** Every grade and width with stock, a roll part, a setup width or demand. */
      const widthFigures = Effect.fn("RollStockRepo.widthFigures")(function* () {
        const [all, parts, rolls, held, jobs] = yield* Effect.all([
          grades(),
          rollParts(),
          rollsOnHand(),
          holds(),
          demandJobs(),
        ]);
        const demand = jobDemandOf(jobs, all, held.byJob);
        const gradeOf = new Map(all.map((g) => [g.code.trim().toLowerCase(), g]));
        interface Acc {
          grade: string;
          widthIn: number;
          lbPerMsf: number;
          rolls: number;
          lbs: number;
          onOrderLbs: number;
          usedLbs: number;
          demandLbs: number;
          heldLbs: number;
          minRolls: number;
          rollLbs: number | null;
          parts: Array<typeof PartRow.Type>;
        }
        const acc = new Map<string, Acc>();
        const entry = (grade: string, widthIn: number, lbPerMsf: number) => {
          const k = keyOf(grade, widthIn);
          let a = acc.get(k);
          if (!a) {
            const g = gradeOf.get(grade.trim().toLowerCase());
            a = {
              grade: g?.code ?? grade,
              widthIn: r3(widthIn),
              lbPerMsf: g?.lbPerMsf ?? lbPerMsf,
              rolls: 0,
              lbs: 0,
              onOrderLbs: 0,
              usedLbs: 0,
              demandLbs: 0,
              heldLbs: 0,
              minRolls: 0,
              rollLbs: null,
              parts: [],
            };
            acc.set(k, a);
          }
          return a;
        };
        for (const g of all) {
          if (!g.active) continue;
          for (const w of g.widths) {
            const a = entry(g.code, w.widthIn, g.lbPerMsf);
            a.minRolls = w.minRolls;
            a.rollLbs = w.rollLbs;
          }
        }
        for (const p of parts) {
          const a = entry(p.grade, p.widthIn, p.lbPerMsf);
          a.onOrderLbs += p.onOrderLbs;
          a.usedLbs += p.usedLbs;
          a.parts.push(p);
        }
        for (const r of rolls) {
          const a = entry(r.grade, r.widthIn, r.lbPerMsf);
          a.rolls += 1;
          a.lbs += r.lbs;
          // Feet planned past what the roll holds are still to come off another: demand.
          const planned = (held.byPallet.get(r.palletId) ?? []).reduce((sum, h) => sum + h.lbs, 0);
          a.heldLbs += Math.min(planned, r.lbs);
          a.demandLbs += Math.max(0, planned - r.lbs);
        }
        for (const d of demand) {
          if (d.widthIn === null) continue;
          const g = gradeOf.get(d.grade.trim().toLowerCase())!;
          entry(g.code, d.widthIn, g.lbPerMsf).demandLbs += d.remainingLbs;
        }
        return { all, gradeOf, rolls, held: held.byPallet, entries: [...acc.values()] };
      });

      /** Held feet are stock spoken for: they count once, against what is on hand. */
      const isShort = (a: {
        lbs: number;
        onOrderLbs: number;
        demandLbs: number;
        heldLbs: number;
        minRolls: number;
        rollLbs: number | null;
      }) => {
        const cover = a.lbs + a.onOrderLbs;
        const belowMin = a.rollLbs !== null && cover + 1e-6 < a.minRolls * a.rollLbs;
        const demandOverStock = a.demandLbs + a.heldLbs > cover + 1e-6;
        return { belowMin, demandOverStock };
      };

      const stock = Effect.fn("RollStockRepo.stock")(function* () {
        const { gradeOf, rolls, held, entries } = yield* widthFigures();
        const widths = entries
          .filter((a) => a.rolls > 0 || a.onOrderLbs > 0 || a.demandLbs > 0 || a.rollLbs !== null)
          .sort(
            (a, b) =>
              a.grade.toLowerCase().localeCompare(b.grade.toLowerCase()) || a.widthIn - b.widthIn,
          )
          .map((a) => {
            const g = gradeOf.get(a.grade.trim().toLowerCase());
            const f = rollFigures(a.lbs, a.widthIn, a.lbPerMsf);
            const d = rollFigures(a.demandLbs, a.widthIn, a.lbPerMsf);
            const h = rollFigures(a.heldLbs, a.widthIn, a.lbPerMsf);
            return new RollWidthStock({
              grade: a.grade,
              gradeId: g?.id ?? null,
              supplierCode: g?.supplierCode ?? null,
              widthIn: a.widthIn,
              lbPerMsf: a.lbPerMsf,
              rolls: a.rolls,
              lbs: r1(a.lbs),
              tons: r3(f.tons),
              linFt: r1(f.linFt),
              sqFt: r1(f.msf * 1000),
              onOrderLbs: r1(a.onOrderLbs),
              demandLbs: r1(a.demandLbs),
              demandLinFt: r1(d.linFt),
              heldLbs: r1(a.heldLbs),
              heldLinFt: r1(h.linFt),
              minRolls: a.minRolls,
              rollLbs: a.rollLbs,
              ...isShort(a),
            });
          });
        return new RollStock({
          widths,
          rolls: rolls.map((r) => {
            const f = rollFigures(r.lbs, r.widthIn, r.lbPerMsf);
            const on = held.get(r.palletId) ?? [];
            return new RollOnHand({
              ...r,
              heldLinFt: r1(
                Math.min(
                  f.linFt,
                  on.reduce((sum, x) => sum + x.linFt, 0),
                ),
              ),
              heldFor: [...new Set(on.map((x) => x.woNo))],
              tons: r3(f.tons),
              linFt: r1(f.linFt),
              sqFt: r1(f.msf * 1000),
            });
          }),
        });
      });

      const toOrder = Effect.fn("RollStockRepo.toOrder")(function* (input: {
        readonly supplierCode?: string;
        readonly showCosts: boolean;
      }) {
        const [{ all, entries }, suppliers] = yield* Effect.all([
          widthFigures(),
          ruleRows(input.supplierCode),
        ]);
        const byKey = new Map(entries.map((a) => [keyOf(a.grade, a.widthIn), a]));
        const rates = yield* buyingRates(sql);
        return suppliers.map((s) => {
          const rule = toRule(s);
          // The supplier's stocked widths: those set up on its active grades.
          const widths = all
            .filter((g) => g.active && g.supplierCode === s.supplierCode)
            .flatMap((g) => g.widths.map((w) => byKey.get(keyOf(g.code, w.widthIn))!));
          const truck = proposeTruck(
            widths.map((a) => ({
              key: keyOf(a.grade, a.widthIn),
              rollLbs: a.rollLbs ?? 0,
              onHandLbs: a.lbs,
              onOrderLbs: a.onOrderLbs,
              // Feet held on rolls are spoken for: on hand still counts them, so they are
              // demand too, once.
              demandLbs: a.demandLbs + a.heldLbs,
              minRolls: a.minRolls,
              usageLbs: Math.max(0, a.usedLbs) + a.demandLbs + a.heldLbs,
            })),
            { minRolls: rule.minRolls, maxRolls: rule.maxRolls, maxLbs: rule.maxLbs },
          );
          const lines = widths.map((a, i) => {
            const t = truck.lines[i]!;
            const part = a.parts.find((p) => p.active) ?? a.parts[0] ?? null;
            return new RollOrderLine({
              grade: a.grade,
              widthIn: a.widthIn,
              lbPerMsf: a.lbPerMsf,
              rollLbs: a.rollLbs ?? 0,
              onHandLbs: r1(a.lbs),
              onOrderLbs: r1(a.onOrderLbs),
              demandLbs: r1(a.demandLbs + a.heldLbs),
              minRolls: a.minRolls,
              usageLbs: r1(Math.max(0, a.usedLbs) + a.demandLbs + a.heldLbs),
              shortLbs: r1(t.shortLbs),
              shortRolls: t.shortRolls,
              topUpRolls: t.topUpRolls,
              rolls: t.rolls,
              lbs: r1(t.lbs),
              partId: part?.id ?? null,
              partNo: part?.partNo ?? null,
              lastPricePerTon: input.showCosts ? lastPriceIn(part, s.currencyCode, rates) : null,
            });
          });
          return new RollOrderProposal({
            supplierCode: s.supplierCode,
            supplierName: s.supplierName,
            currencyCode: s.currencyCode,
            minRolls: rule.minRolls,
            maxRolls: rule.maxRolls,
            maxLbs: rule.maxLbs,
            lines,
            rolls: truck.rolls,
            lbs: r1(truck.lbs),
            shortWidths: widths.filter((a) => {
              const s2 = isShort(a);
              return s2.belowMin || s2.demandOverStock;
            }).length,
            warnings: truck.warnings,
          });
        });
      });

      const countToOrder = Effect.fn("RollStockRepo.countToOrder")(function* () {
        const { entries } = yield* widthFigures();
        return entries.filter((a) => {
          const s = isShort(a);
          return s.belowMin || s.demandOverStock;
        }).length;
      });

      const raise = Effect.fn("RollStockRepo.raise")(
        function* (input: RaiseRollStockOrderInput) {
          const all = yield* grades();
          const parts = yield* rollParts();
          const rates = yield* buyingRates(sql);
          const { currencyCode } = yield* supplierCurrency(sql, input.supplierCode);
          const lines = [];
          let totalRolls = 0;
          for (const line of input.lines) {
            const grade = all.find((g) => g.code.toLowerCase() === line.grade.trim().toLowerCase());
            if (!grade) {
              return yield* new ValidationFailed({
                message: `Set up roll grade ${line.grade} first (Setup, Roll grades)`,
              });
            }
            if (grade.supplierCode !== null && grade.supplierCode !== input.supplierCode) {
              return yield* new ValidationFailed({
                message: `${grade.code} rolls come from ${grade.supplierCode}, not ${input.supplierCode}`,
              });
            }
            const width = grade.widths.find((w) => r3(w.widthIn) === r3(line.widthIn));
            const lbs = line.lbs ?? (width ? line.rolls * width.rollLbs : undefined);
            if (lbs === undefined) {
              return yield* new ValidationFailed({
                message: `Give the pounds for ${grade.code} ${widthText(line.widthIn)}: the width has no full-roll weight set up`,
              });
            }
            const k = keyOf(grade.code, line.widthIn);
            const matching = parts.filter((p) => keyOf(p.grade, p.widthIn) === k);
            let part = matching.find((p) => p.active) ?? matching[0];
            let partId = part?.id;
            if (partId === undefined) {
              const made = yield* stockRepo
                .createPart({
                  kind: "roll",
                  grade: grade.code,
                  rollWidthIn: r3(line.widthIn),
                  lbPerMsf: grade.lbPerMsf,
                })
                .pipe(
                  Effect.catchIf(
                    (e): e is AlreadyExists => e instanceof AlreadyExists,
                    (e) =>
                      Effect.fail(
                        new ValidationFailed({
                          message: `Part ${e.key} already exists as another part: add the roll on the Stock screen`,
                        }),
                      ),
                  ),
                );
              partId = made.id;
              part = undefined;
            }
            totalRolls += line.rolls;
            const f = rollFigures(lbs, line.widthIn, grade.lbPerMsf);
            lines.push({
              partId,
              quantity: Math.round(lbs),
              price: input.pricePerTon ?? lastPriceIn(part, currencyCode, rates) ?? 0,
              priceBasis: "per_ton" as const,
              description: `${line.rolls} ${line.rolls === 1 ? "roll" : "rolls"} ${grade.code} ${widthText(line.widthIn)} wide: ${r3(f.tons)} t, ${intText(f.linFt)} lin ft`,
              ...(input.dueOn === undefined ? {} : { dueOn: input.dueOn }),
            });
          }
          const notes = [
            `Roll stock truck: ${totalRolls} ${totalRolls === 1 ? "roll" : "rolls"}, for general stock.`,
            ...(input.notes?.trim() ? [input.notes.trim()] : []),
          ].join("\n");
          return yield* purchasing
            .createPurchaseOrder({
              type: "board",
              supplierCode: input.supplierCode,
              notes,
              lines,
            })
            .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die));
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return RollStockRepo.of({
        grades,
        upsertGrade,
        deleteGrade,
        rules,
        setRule,
        stock,
        jobDemand,
        toOrder,
        countToOrder,
        raise,
      });
    }),
  );
}
