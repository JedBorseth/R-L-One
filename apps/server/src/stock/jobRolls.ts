import {
  JobRollChoice,
  JobRollPlan,
  type JobRollProblem,
  JobRolls,
  type JobRollUsed,
  linFtToLbs,
  type PlanJobRollInput,
  planJobRolls,
  rollFigures,
  rollFitAt,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import type * as SqlClient from "effect/sql/SqlClient";
import { PIECES_PER_BOX } from "../production/pieces.ts";
import {
  ORDER_SHEET_LENGTH,
  ORDER_SHEET_WIDTH,
  PRESS_PER_ORDER_SHEET,
  WORKS_ORDER_JOINS,
} from "../production/rows.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";

/**
 * The roll a job is sheeted off (Trello card 99, docs/roll-stock.md "Planning a job's roll").
 * A plan (`job_rolls`) holds linear feet on a roll for an open job until the run is booked; the
 * feet are worked out from the job's sheet size and quantity unless the planner typed them.
 * Plain functions over `SqlClient`, so roll stock and production booking share them.
 */

const OPEN = ["open", "in_progress"];

const Facts = Schema.Struct({
  woNo: Schema.Int,
  status: Schema.String,
  wasteLinFt: Schema.Number,
  grade: Schema.NullOr(Schema.String),
  directional: Schema.Boolean,
  sheetWidth16ths: Schema.NullOr(Schema.Number),
  sheetLength16ths: Schema.NullOr(Schema.Number),
  sheets: Schema.Number,
  issued: Schema.Array(
    Schema.Struct({
      widthIn: Schema.Number,
      lbPerMsf: Schema.Number,
      grade: Schema.NullOr(Schema.String),
      lbs: Schema.Number,
    }),
  ),
});
type Facts = typeof Facts.Type;
const Plan = Schema.Struct({
  ...Struct.pick(JobRollPlan.fields, [
    "id",
    "palletId",
    "partNo",
    "grade",
    "widthIn",
    "locationCode",
    "usedOn",
    "usedLinFt",
  ]),
  woNo: Schema.Int,
  linFt: Schema.NullOr(Schema.Number),
  lbPerMsf: Schema.Number,
  lbs: Schema.Number,
  jobStatus: Schema.String,
});
type Plan = typeof Plan.Type;
const readFacts = rowsAs(Facts);
const readPlans = rowsAs(Plan);
const readRolls = rowsOf({
  ...Struct.pick(JobRollChoice.fields, [
    "palletId",
    "partNo",
    "widthIn",
    "locationCode",
    "receivedOn",
  ]),
  lbPerMsf: Schema.Number,
  lbs: Schema.Number,
});

const readPallets = rowsOf({
  id: Schema.Int,
  kind: Schema.String,
  grade: Schema.String,
  lbs: Schema.Number,
  worksOrderNo: Schema.NullOr(Schema.Int),
});

const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const sameGrade = (a: string | null, b: string | null) =>
  a !== null && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Columns: job `w`'s order sheet and how many, as board is issued (docs/sheet-sizes.md). */
export const JOB_SHEETS = `
  ${ORDER_SHEET_WIDTH}::float8 AS "sheetWidth16ths",
  ${ORDER_SHEET_LENGTH}::float8 AS "sheetLength16ths",
  coalesce(ceil(w.quantity * ${PIECES_PER_BOX}
                / (greatest(coalesce(v.number_out_deckle, 1) * coalesce(v.number_out_chop, 1), 1)
                   * ${PRESS_PER_ORDER_SHEET})), 0)::float8 AS sheets`;

/** Joins item version `v` to the board it runs on, whose grade is `JOB_GRADE`. */
export const JOB_GRADE_JOINS = `
  LEFT JOIN supplier_materials rsm ON rsm.id = v.supplier_material_id
  LEFT JOIN materials rmm ON rmm.id = rsm.material_id
  LEFT JOIN parts rsp ON rsp.id = v.stock_board_part_id
  LEFT JOIN materials rsg ON rsg.id = rsp.material_id`;
export const JOB_GRADE = "coalesce(rmm.grade, rsg.grade, rsp.roll_grade)";

/** `JOB_SHEETS`' sheet in inches; null where the item has none. */
export const sheetInches = (job: Pick<Facts, "sheetWidth16ths" | "sheetLength16ths">) => ({
  sheetWidthIn: job.sheetWidth16ths ? job.sheetWidth16ths / 16 : null,
  sheetLengthIn: job.sheetLength16ths ? job.sheetLength16ths / 16 : null,
});

/**
 * Each of `woNos`' sheet, sheets and roll grade. `issued` is the rolls it has been issued, planned
 * or not, less what came back: one row an issue, in the order used.
 */
const jobFacts = (sql: SqlClient.SqlClient, woNos: ReadonlyArray<number>) =>
  woNos.length === 0
    ? Effect.succeed<ReadonlyArray<Facts>>([])
    : sql`
        SELECT w.wo_no AS "woNo", w.status, w.roll_waste_ft::float8 AS "wasteLinFt",
               g.code AS grade, coalesce(g.directional, false) AS directional,
               ${sql.literal(JOB_SHEETS)},
               coalesce((
                 SELECT json_agg(json_build_object(
                          'widthIn', ri.width_in, 'lbPerMsf', ri.lb_per_msf, 'grade', ri.grade,
                          'lbs', ri.lbs) ORDER BY ri.first)
                 FROM (
                   SELECT coalesce(rmi.reversal_of, rmi.id) AS first,
                          rip.roll_width_in::float8 AS width_in,
                          rip.lb_per_msf::float8 AS lb_per_msf, rip.roll_grade AS grade,
                          sum(rmi.quantity)::float8 AS lbs
                   FROM material_issues rmi JOIN parts rip ON rip.id = rmi.part_id
                   WHERE rmi.wo_no = w.wo_no AND rip.kind = 'roll'
                     AND rip.roll_width_in > 0 AND rip.lb_per_msf > 0
                   GROUP BY coalesce(rmi.reversal_of, rmi.id), rip.id
                   HAVING sum(rmi.quantity) > 0
                 ) ri), '[]'::json) AS issued
        FROM works_orders w ${sql.literal(WORKS_ORDER_JOINS)}
        ${sql.literal(JOB_GRADE_JOINS)}
        LEFT JOIN roll_grades g ON g.active AND v.id IS NOT NULL AND NOT v.bought_in
          AND lower(g.code) = lower(${sql.literal(JOB_GRADE)})
        WHERE w.wo_no IN ${sql.in(woNos)}
      `.pipe(readFacts);

/** Every plan still holding feet (open job, roll unused), and every plan of `woNo`. */
const planRows = (sql: SqlClient.SqlClient, woNo: number | null) =>
  sql`
    SELECT jr.id, jr.wo_no AS "woNo", jr.pallet_id AS "palletId", jr.lin_ft::float8 AS "linFt",
           (jr.used_at AT TIME ZONE 'America/Vancouver')::date::text AS "usedOn",
           jr.used_lin_ft::float8 AS "usedLinFt",
           p.part_no AS "partNo", coalesce(p.roll_grade, '') AS grade,
           coalesce(p.roll_width_in, 0)::float8 AS "widthIn",
           coalesce(p.lb_per_msf, 0)::float8 AS "lbPerMsf", pl.quantity::float8 AS lbs,
           pl.location_code AS "locationCode", w.status AS "jobStatus"
    FROM job_rolls jr
    JOIN works_orders w ON w.wo_no = jr.wo_no
    JOIN pallets pl ON pl.id = jr.pallet_id
    JOIN parts p ON p.id = pl.part_id
    WHERE (jr.used_at IS NULL AND w.status IN ${sql.in(OPEN)})
       ${woNo === null ? sql`` : sql`OR jr.wo_no = ${woNo}`}
    ORDER BY jr.wo_no, jr.id
  `.pipe(readPlans);

/** The feet of its grade a job has taken off rolls already, first first. */
const usedOf = (facts: Facts | undefined): ReadonlyArray<JobRollUsed> =>
  (facts?.issued ?? [])
    .filter((r) => sameGrade(r.grade, facts?.grade ?? null))
    .map((r) => ({ widthIn: r3(r.widthIn), linFt: r1(rollLinFt(r)) }));

interface Worked {
  readonly plan: Plan;
  readonly figures: ReturnType<typeof planJobRolls>["rolls"][number] | null;
}

/**
 * One job's unused plans with their feet worked out, given the rolls it has used and what each
 * planned roll has free to it.
 */
const workJob = (
  facts: Facts | undefined,
  used: ReadonlyArray<JobRollUsed>,
  plans: ReadonlyArray<Plan>,
  free: (p: Plan) => number,
) => {
  const { sheetWidthIn = null, sheetLengthIn = null } = facts ? sheetInches(facts) : {};
  if (!facts || sheetWidthIn === null || sheetLengthIn === null) {
    return { worked: plans.map((plan): Worked => ({ plan, figures: null })), shortSheets: 0 };
  }
  const result = planJobRolls({
    sheetWidthIn,
    sheetLengthIn,
    sheets: facts.sheets,
    directional: facts.directional,
    wasteLinFt: facts.wasteLinFt,
    used,
    rolls: plans.map((p) => ({ widthIn: p.widthIn, availableLinFt: free(p), linFt: p.linFt })),
  });

  return {
    worked: plans.map((plan, i): Worked => ({ plan, figures: result.rolls[i] ?? null })),
    shortSheets: result.shortSheets,
  };
};

const rollLinFt = (p: { lbs: number; widthIn: number; lbPerMsf: number }) =>
  rollFigures(Math.max(0, p.lbs), p.widthIn, p.lbPerMsf).linFt;

/** The feet a plan holds when its job's figures can't be worked out: what was typed, else 0. */
const heldOf = (w: Worked) => w.figures?.linFt ?? w.plan.linFt ?? 0;

/** The feet each of `plans` holds, every job's worked out against what its rolls hold. */
const holdsOf = Effect.fn("jobRolls.holdsOf")(function* (
  sql: SqlClient.SqlClient,
  plans: ReadonlyArray<Plan>,
) {
  const woNos = [...new Set(plans.map((p) => p.woNo))];
  const facts = new Map((yield* jobFacts(sql, woNos)).map((f) => [f.woNo, f]));
  return woNos.flatMap((woNo) => {
    const own = plans.filter((p) => p.woNo === woNo);
    const { worked } = workJob(facts.get(woNo), usedOf(facts.get(woNo)), own, rollLinFt);
    return worked.map((w) => ({ plan: w.plan, linFt: heldOf(w) }));
  });
});

/** Feet held on each roll by open jobs' unused plans: palletId → each job's planned feet. */
export const rollHolds = Effect.fn("jobRolls.holds")(function* (sql: SqlClient.SqlClient) {
  const plans = (yield* planRows(sql, null)).filter((p) => p.usedOn === null);
  const holds = new Map<
    number,
    Array<{ woNo: number; linFt: number; lbs: number; widthIn: number }>
  >();
  for (const { plan, linFt } of yield* holdsOf(sql, plans)) {
    const { palletId, woNo, widthIn, lbPerMsf } = plan;
    const lbs = linFtToLbs(linFt, widthIn, lbPerMsf);
    holds.set(palletId, [...(holds.get(palletId) ?? []), { woNo, linFt, lbs, widthIn }]);
  }
  return holds;
});

/** Rolls of `grade` in stock that job `woNo` may run off. */
const rollsOf = (sql: SqlClient.SqlClient, grade: string, woNo: number) =>
  sql`
    SELECT pl.id AS "palletId", p.part_no AS "partNo", p.roll_width_in::float8 AS "widthIn",
           p.lb_per_msf::float8 AS "lbPerMsf", pl.quantity::float8 AS lbs,
           pl.location_code AS "locationCode",
           (pl.created_at AT TIME ZONE 'America/Vancouver')::date::text AS "receivedOn"
    FROM pallets pl JOIN parts p ON p.id = pl.part_id
    WHERE p.kind = 'roll' AND p.active AND lower(p.roll_grade) = lower(${grade})
      AND p.roll_width_in > 0 AND pl.quantity > 0
      AND (pl.works_order_no IS NULL OR pl.works_order_no = ${woNo})
    ORDER BY p.roll_width_in, pl.created_at, pl.id
  `.pipe(readRolls);

/** Job `woNo`'s rolls: its plans, the rolls used, and the rolls it could run off. */
export const loadJobRolls = Effect.fn("jobRolls.load")(function* (
  sql: SqlClient.SqlClient,
  woNo: number,
) {
  const [facts] = yield* jobFacts(sql, [woNo]);
  if (!facts) return yield* notFound("WorksOrder", woNo);
  const all = yield* planRows(sql, woNo);
  const others = yield* holdsOf(
    sql,
    all.filter((p) => p.woNo !== woNo && p.usedOn === null && OPEN.includes(p.jobStatus)),
  );

  const heldElsewhere = (palletId: number) =>
    others.filter((o) => o.plan.palletId === palletId).reduce((sum, o) => sum + o.linFt, 0);
  const freeTo = (p: { palletId: number; lbs: number; widthIn: number; lbPerMsf: number }) =>
    Math.max(0, rollLinFt(p) - heldElsewhere(p.palletId));

  const mine = all.filter((p) => p.woNo === woNo);
  const unused = mine.filter((p) => p.usedOn === null);
  const { sheetWidthIn, sheetLengthIn } = sheetInches(facts);
  const issued = usedOf(facts);
  const { worked, shortSheets } = workJob(facts, issued, unused, freeTo);

  const toPlan = (w: Worked) => {
    const f = w.figures;
    const p = w.plan;
    return new JobRollPlan({
      across: null,
      turned: false,
      cutIn: null,
      cuts: 0,
      sheets: 0,
      short: false,
      ...f,
      ...p,
      widthIn: r3(p.widthIn),
      rollLinFt: r1(rollLinFt(p)),
      heldElsewhereLinFt: r1(heldElsewhere(p.palletId)),
      trimIn: f && f.trimIn !== null ? r3(f.trimIn) : null,
      linFt: r1(heldOf(w)),
      typed: p.linFt !== null,
      calculatedLinFt: r1(f?.calculatedLinFt ?? 0),
      wasteLinFt: r1(f?.wasteLinFt ?? 0),
    });
  };
  const base = {
    woNo,
    status: facts.status,
    directional: facts.directional,
    sheetWidthIn,
    sheetLengthIn,
    sheets: Math.round(facts.sheets),
    wasteLinFt: facts.wasteLinFt,
    used: mine.filter((p) => p.usedOn !== null).map((plan) => toPlan({ plan, figures: null })),
    issued,
  };
  if (facts.grade === null) {
    return new JobRolls({
      ...base,
      onRoll: unused.length > 0,
      grade: null,
      plans: worked.map(toPlan),
      shortSheets: 0,
      choices: [],
      suggestedPalletId: null,
      problem: "not_roll",
    });
  }

  // What the rolls already used leave to run; they took the set-up waste.
  const sheetsLeft = workJob(facts, issued, [], freeTo).shortSheets;
  const wasteLeft = issued.length > 0 ? 0 : facts.wasteLinFt;
  const rolls = yield* rollsOf(sql, facts.grade, woNo);
  const mineOpen = new Set(unused.map((p) => p.palletId));
  const choices = rolls.map((r) => {
    const fit =
      sheetWidthIn && sheetLengthIn
        ? rollFitAt({
            sheetWidthIn,
            sheetLengthIn,
            sheets: Math.max(1, sheetsLeft),
            widthIn: r.widthIn,
            directional: facts.directional,
          })
        : null;
    const free = freeTo(r);
    const linFt = fit ? fit.linFt + wasteLeft : null;
    return {
      fit,
      planned: mineOpen.has(r.palletId),
      choice: new JobRollChoice({
        ...r,
        widthIn: r3(r.widthIn),
        rollLinFt: r1(rollLinFt(r)),
        freeLinFt: r1(free),
        across: fit?.across ?? null,
        turned: fit?.turned ?? false,
        trimIn: fit ? r3(fit.trimIn) : null,
        linFt: linFt === null ? null : r1(linFt),
        wastePct: fit ? r3(fit.wastePct) : null,
        enough: linFt !== null && free + 0.05 >= linFt,
      }),
    };
  });

  // Start with the width that takes least board (then less trim, the narrower roll), and on it
  // the oldest roll with the feet free, else the one with most free.
  const fitting = choices.filter((c) => c.fit !== null && c.choice.freeLinFt > 0);
  let suggested: JobRollChoice | null = null;
  if (fitting.length > 0) {
    const best = fitting.reduce((a, b) => {
      const fa = a.fit!;
      const fb = b.fit!;
      if (Math.abs(fa.sqFt - fb.sqFt) > 1e-6) return fa.sqFt < fb.sqFt ? a : b;
      if (Math.abs(fa.trimIn - fb.trimIn) > 1e-6) return fa.trimIn < fb.trimIn ? a : b;
      return fa.widthIn <= fb.widthIn ? a : b;
    });

    const onWidth = fitting.filter((c) => c.choice.widthIn === best.choice.widthIn);
    suggested =
      onWidth.find((c) => c.choice.enough)?.choice ??
      onWidth.reduce((a, b) => (b.choice.freeLinFt > a.choice.freeLinFt ? b : a)).choice;
  }
  const ordered = [
    ...(suggested ? [suggested] : []),
    ...choices.map((c) => c.choice).filter((c) => c !== suggested),
  ];
  const problem: JobRollProblem | null =
    sheetWidthIn === null || sheetLengthIn === null
      ? "no_sheet_size"
      : rolls.length === 0
        ? "no_rolls"
        : choices.every((c) => c.fit === null)
          ? "does_not_fit"
          : null;
  return new JobRolls({
    ...base,
    onRoll: true,
    grade: facts.grade,
    plans: worked.map(toPlan),
    shortSheets: unused.length > 0 ? shortSheets : 0,
    choices: ordered,
    suggestedPalletId: suggested?.palletId ?? null,
    problem,
  });
});

const jobState = (woNo: number, message: string) => invalidState("WorksOrder", woNo, message);

/** Locks an open job for a change to its rolls. */
const lockOpenJob = Effect.fn("jobRolls.lockOpenJob")(function* (
  sql: SqlClient.SqlClient,
  woNo: number,
) {
  const [job] = yield* sql<{ status: string }>`
    SELECT status FROM works_orders WHERE wo_no = ${woNo} FOR UPDATE
  `;
  if (!job) return yield* notFound("WorksOrder", woNo);
  if (!OPEN.includes(job.status)) return yield* jobState(woNo, `job is ${job.status}`);
});

/** Locks a plan, of job `woNo` when one is named, that is not used yet. */
const lockPlan = Effect.fn("jobRolls.lockPlan")(function* (
  sql: SqlClient.SqlClient,
  planId: number,
  woNo?: number,
) {
  const [plan] = yield* sql<{ id: number; woNo: number; used: boolean }>`
    SELECT id, wo_no AS "woNo", used_at IS NOT NULL AS used FROM job_rolls
    WHERE id = ${planId} FOR UPDATE
  `;
  if (!plan || (woNo !== undefined && plan.woNo !== woNo)) {
    return yield* notFound("JobRoll", planId);
  }
  if (plan.used) {
    return yield* invalidState(
      "JobRoll",
      planId,
      "the roll has been used; book a correction on Roll stock",
    );
  }
  return plan;
});

/** Plans a roll for an open job, or changes a plan's roll or feet. */
export const planJobRoll = Effect.fn("jobRolls.plan")(function* (
  sql: SqlClient.SqlClient,
  { woNo, palletId, planId, linFt = null }: PlanJobRollInput,
) {
  yield* Effect.gen(function* () {
    yield* lockOpenJob(sql, woNo);
    const [facts] = yield* jobFacts(sql, [woNo]);
    if (!facts?.grade) return yield* jobState(woNo, "the job's board is not a roll grade");
    const [pallet] = yield* sql`
      SELECT pl.id, p.kind, coalesce(p.roll_grade, '') AS grade, pl.quantity::float8 AS lbs,
             pl.works_order_no AS "worksOrderNo"
      FROM pallets pl JOIN parts p ON p.id = pl.part_id
      WHERE pl.id = ${palletId}
    `.pipe(readPallets);
    if (!pallet) return yield* notFound("Pallet", palletId);
    if (pallet.kind !== "roll") return yield* invalid(`#${palletId} is not a roll`);
    if (!sameGrade(pallet.grade, facts.grade)) {
      return yield* invalid(
        `Roll #${palletId} is ${pallet.grade}; the job runs off ${facts.grade}`,
      );
    }
    if (!(pallet.lbs > 0)) return yield* invalid(`Roll #${palletId} has nothing left`);
    if (pallet.worksOrderNo !== null && pallet.worksOrderNo !== woNo) {
      return yield* invalidState(
        "Pallet",
        palletId,
        `roll is allocated to job ${pallet.worksOrderNo}`,
      );
    }
    // The roll already planned for the job (unused): that plan changes instead.
    const [same] = yield* sql<{ id: number }>`
      SELECT id FROM job_rolls
      WHERE wo_no = ${woNo} AND pallet_id = ${palletId} AND used_at IS NULL
    `;
    if (planId !== undefined) {
      yield* lockPlan(sql, planId, woNo);
      // Moved onto a roll the job already has: the two become one.
      if (same && same.id !== planId) yield* sql`DELETE FROM job_rolls WHERE id = ${planId}`;
    }
    const changed = same?.id ?? planId;
    yield* changed === undefined
      ? sql`INSERT INTO job_rolls ${sql.insert({ wo_no: woNo, pallet_id: palletId, lin_ft: linFt })}`
      : sql`
          UPDATE job_rolls SET pallet_id = ${palletId}, lin_ft = ${linFt}, updated_at = now()
          WHERE id = ${changed}
        `;
  }).pipe(atomic(sql));
  return yield* loadJobRolls(sql, woNo);
});

/** Takes an unused roll off its job's plan. */
export const removeJobRoll = Effect.fn("jobRolls.remove")(function* (
  sql: SqlClient.SqlClient,
  planId: number,
) {
  const { woNo } = yield* lockPlan(sql, planId).pipe(
    Effect.tap(sql`DELETE FROM job_rolls WHERE id = ${planId}`),
    atomic(sql),
  );
  return yield* loadJobRolls(sql, woNo);
});

/** Sets an open job's set-up waste, linear feet added to its first roll. */
export const setJobRollWaste = Effect.fn("jobRolls.setWaste")(function* (
  sql: SqlClient.SqlClient,
  woNo: number,
  wasteLinFt: number,
) {
  yield* lockOpenJob(sql, woNo).pipe(
    Effect.andThen(
      sql`UPDATE works_orders SET roll_waste_ft = ${r1(wasteLinFt)} WHERE wo_no = ${woNo}`,
    ),
    atomic(sql),
  );
  return yield* loadJobRolls(sql, woNo);
});

/** A planned roll to issue when the run is booked: the pallet, and the pounds its feet weigh. */
export interface RollToUse {
  readonly planId: number;
  readonly palletId: number;
  readonly linFt: number;
  readonly lbs: number;
  readonly rollLbs: number;
  readonly label: string;
}

/**
 * What booking job `woNo`'s run uses off its planned rolls: each unused plan at the feet booked
 * (`given`), else its planned feet. Plans booked at 0 feet are taken off the plan. The caller
 * issues each roll and marks its plan used (`markRollUsed`).
 */
export const rollsToUse = Effect.fn("jobRolls.toUse")(
  function* (
    sql: SqlClient.SqlClient,
    woNo: number,
    given: ReadonlyArray<{ readonly planId: number; readonly linFt: number }>,
  ) {
    if (given.length === 0) {
      // Most jobs have no roll planned: one cheap look before working anything out.
      const any = yield* sql`
        SELECT id FROM job_rolls WHERE wo_no = ${woNo} AND used_at IS NULL LIMIT 1
      `;
      if (any.length === 0) return [] as ReadonlyArray<RollToUse>;
    }
    const job = yield* loadJobRolls(sql, woNo);
    const byPlan = new Map(given.map((g) => [g.planId, g.linFt]));
    for (const g of given) {
      if (!job.plans.some((p) => p.id === g.planId)) {
        return yield* invalid(`Roll plan ${g.planId} is not a roll still planned for job ${woNo}`);
      }
    }
    const rows = (yield* planRows(sql, woNo)).filter((p) => p.woNo === woNo);
    const out: Array<RollToUse> = [];
    for (const plan of job.plans) {
      const booked = byPlan.get(plan.id);
      if (booked !== undefined && !(booked > 0)) {
        // Booked at 0: the roll was not used, so it comes off the plan.
        yield* sql`DELETE FROM job_rolls WHERE id = ${plan.id} AND used_at IS NULL`;
        continue;
      }
      const linFt = booked ?? plan.linFt;
      // Feet that can't be worked out (no sheet size) are left planned, not guessed.
      if (!(linFt > 0)) continue;
      const row = rows.find((p) => p.id === plan.id)!;
      out.push({
        planId: plan.id,
        palletId: plan.palletId,
        linFt: r1(linFt),
        lbs: Math.round(linFtToLbs(linFt, row.widthIn, row.lbPerMsf) * 100) / 100,
        rollLbs: row.lbs,
        label: `${plan.grade} ${r3(plan.widthIn)}" roll #${plan.palletId}`,
      });
    }
    return out;
  },
  Effect.catchTag("SqlError", Effect.die),
);

/**
 * Marks job `woNo`'s unused plans on `palletIds` used by material issue `issueId`, at the feet
 * that issue's pounds give. Any issue of a planned roll to its job does this, so "Use on job"
 * on Roll stock and booking the run never take the same feet twice.
 */
export const markRollUsed = (
  sql: SqlClient.SqlClient,
  woNo: number,
  issues: ReadonlyArray<{ readonly palletId: number; readonly issueId: number }>,
) =>
  Effect.forEach(
    issues,
    ({ palletId, issueId }) => sql`
      UPDATE job_rolls jr
      SET used_at = now(), material_issue_id = ${issueId}, updated_at = now(),
          used_lin_ft = round((mi.quantity / nullif(p.lb_per_msf, 0) * 12000
                               / nullif(p.roll_width_in, 0))::numeric, 1)
      FROM material_issues mi JOIN parts p ON p.id = mi.part_id
      WHERE mi.id = ${issueId} AND p.kind = 'roll'
        AND jr.wo_no = ${woNo} AND jr.pallet_id = ${palletId} AND jr.used_at IS NULL
    `,
    { discard: true },
  );
