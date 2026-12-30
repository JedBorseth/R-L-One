import {
  bestRollFit,
  IsoDate,
  linFtToLbs,
  RollGrade,
  RollGradeWidth,
  RollJobDemand,
  rollFigures,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { PIECES_PER_BOX } from "../production/pieces.ts";
import {
  ORDER_SHEET_LENGTH,
  ORDER_SHEET_WIDTH,
  PRESS_PER_ORDER_SHEET,
  WORKS_ORDER_JOINS,
} from "../production/rows.ts";
import { rollHolds } from "./jobRolls.ts";

/**
 * What open jobs need of each roll grade (docs/roll-stock.md, "Job demand"): shared by Roll stock
 * and the stock lists' Required figure (`partFigures`). Plain functions over `SqlClient`.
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
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(JobRow));
export const decodeGrades = Schema.decodeUnknownEffect(Schema.Array(GradeRow));
const decodeParts = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      grade: Schema.String,
      widthIn: Schema.Number,
      pallets: Schema.Array(Schema.Int),
    }),
  ),
);

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r1 = (v: number) => Math.round(v * 10) / 10;
/** A grade and width as one key: grades match without regard to case. */
export const gradeWidthKey = (grade: string, widthIn: number) =>
  `${grade.trim().toLowerCase()}|${r3(widthIn)}`;
export const widthText = (inches: number) => `${r3(inches)}"`;

export const GRADES_SQL = `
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

export const toGrade = (row: typeof GradeRow.Type) =>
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

/** Every roll grade, by code. */
export const rollGrades = (sql: SqlClient.SqlClient) =>
  sql.unsafe(`${GRADES_SQL} ORDER BY lower(g.code)`).pipe(
    Effect.flatMap(decodeGrades),
    Effect.orDie,
    Effect.map((rows) => rows.map(toGrade)),
  );

/** Feet held on rolls by open jobs' plans (card 99), per roll and per job. */
export const rollHoldsByJob = (sql: SqlClient.SqlClient) =>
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
export const rollDemandJobs = (sql: SqlClient.SqlClient) =>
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

/** What an open job still needs of a roll part, in pounds. */
export interface RollNeed {
  readonly partId: number;
  readonly woNo: number;
  readonly lbs: number;
}

/**
 * Every open job's need of the roll parts: what its plans hold on each part's rolls, and the rest
 * on the part of its best width (the oldest active one, when several share a grade and width). A
 * width with no roll part yet has nothing to show it on; Roll stock lists it.
 */
export const rollNeeds = Effect.fn("rollDemand.needs")(
  function* (sql: SqlClient.SqlClient) {
    const [grades, held, jobs, parts] = yield* Effect.all([
      rollGrades(sql),
      rollHoldsByJob(sql),
      rollDemandJobs(sql),
      sql`
        SELECT p.id, coalesce(p.roll_grade, '') AS grade, p.roll_width_in::float8 AS "widthIn",
               ARRAY(SELECT pl.id FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0)
                 AS pallets
        FROM parts p WHERE p.kind = 'roll' AND p.roll_width_in > 0
        ORDER BY p.active DESC, p.id
      `.pipe(Effect.flatMap(decodeParts)),
    ]);
    const partOf = new Map<string, number>();
    const partOfPallet = new Map<number, number>();
    for (const p of parts) {
      const key = gradeWidthKey(p.grade, p.widthIn);
      if (!partOf.has(key)) partOf.set(key, p.id);
      for (const palletId of p.pallets) partOfPallet.set(palletId, p.id);
    }
    const needs = new Map<string, RollNeed>();
    const add = (partId: number | undefined, woNo: number, lbs: number) => {
      if (partId === undefined || !(lbs > 0)) return;
      const key = `${partId}|${woNo}`;
      needs.set(key, { partId, woNo, lbs: (needs.get(key)?.lbs ?? 0) + lbs });
    };
    for (const [palletId, holds] of held.byPallet) {
      for (const h of holds) add(partOfPallet.get(palletId), h.woNo, h.lbs);
    }
    for (const d of jobDemandOf(jobs, grades, held.byJob)) {
      if (d.widthIn !== null) {
        add(partOf.get(gradeWidthKey(d.grade, d.widthIn)), d.woNo, d.remainingLbs);
      }
    }
    return [...needs.values()].map((n) => ({ ...n, lbs: Math.round(n.lbs * 100) / 100 }));
  },
  Effect.catchTag("SqlError", Effect.die),
  Effect.catchTag("SchemaError", Effect.die),
);
