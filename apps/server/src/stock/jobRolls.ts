import {
  InvalidState,
  IsoDate,
  JobRollChoice,
  JobRollPlan,
  type JobRollProblem,
  JobRolls,
  type JobRollUsed,
  linFtToLbs,
  NotFound,
  type PlanJobRollInput,
  planJobRolls,
  rollFigures,
  rollFitAt,
  ValidationFailed,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";
import { PIECES_PER_BOX } from "../production/pieces.ts";
import {
  ORDER_SHEET_LENGTH,
  ORDER_SHEET_WIDTH,
  PRESS_PER_ORDER_SHEET,
  WORKS_ORDER_JOINS,
} from "../production/rows.ts";

/**
 * The roll a job is sheeted off (Trello card 99, docs/roll-stock.md "Planning a job's roll").
 * A plan (`job_rolls`) holds linear feet on a roll for an open job until the run is booked; the
 * feet are worked out from the job's sheet size and quantity unless the planner typed them.
 * Plain functions over `SqlClient`, so roll stock and production booking share them.
 */

const OPEN = ["open", "in_progress"];

const JobFactsRow = Schema.Struct({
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
const PlanRow = Schema.Struct({
  id: Schema.Int,
  woNo: Schema.Int,
  palletId: Schema.Int,
  linFt: Schema.NullOr(Schema.Number),
  usedOn: Schema.NullOr(IsoDate),
  usedLinFt: Schema.NullOr(Schema.Number),
  partNo: Schema.String,
  grade: Schema.String,
  widthIn: Schema.Number,
  lbPerMsf: Schema.Number,
  lbs: Schema.Number,
  locationCode: Schema.NullOr(Schema.String),
  jobStatus: Schema.String,
});
const RollRow = Schema.Struct({
  palletId: Schema.Int,
  partNo: Schema.String,
  widthIn: Schema.Number,
  lbPerMsf: Schema.Number,
  lbs: Schema.Number,
  locationCode: Schema.NullOr(Schema.String),
  receivedOn: IsoDate,
});
const decodeFacts = Schema.decodeUnknownEffect(Schema.Array(JobFactsRow));
const decodePlans = Schema.decodeUnknownEffect(Schema.Array(PlanRow));
const decodeRolls = Schema.decodeUnknownEffect(Schema.Array(RollRow));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodePallet = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      kind: Schema.String,
      grade: Schema.String,
      lbs: Schema.Number,
      worksOrderNo: Schema.NullOr(Schema.Int),
    }),
  ),
);
const decodeOwned = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      woNo: Schema.Int,
      used: Schema.Boolean,
      status: Schema.String,
    }),
  ),
);

const byWoNo = <T extends { readonly woNo: number }>(rows: ReadonlyArray<T>) => {
  const out = new Map<number, Array<T>>();
  for (const row of rows) {
    const list = out.get(row.woNo);
    if (list) list.push(row);
    else out.set(row.woNo, [row]);
  }
  return out;
};

const r1 = (v: number) => Math.round(v * 10) / 10;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const sameGrade = (a: string | null, b: string | null) =>
  a !== null && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A job's sheet, sheets and roll grade, for `woNos`: order sheets, as roll demand counts them
 * and board is issued (docs/sheet-sizes.md). `issued` is the rolls it has been issued, planned
 * or not, less what came back: one row an issue, in the order used.
 */
const jobFacts = (
  sql: SqlClient.SqlClient,
  woNos: ReadonlyArray<number>,
): Effect.Effect<ReadonlyArray<typeof JobFactsRow.Type>, SqlError | Schema.SchemaError> =>
  woNos.length === 0
    ? Effect.succeed([])
    : sql`
        SELECT w.wo_no AS "woNo", w.status, w.roll_waste_ft::float8 AS "wasteLinFt",
               g.code AS grade, coalesce(g.directional, false) AS directional,
               ${sql.literal(ORDER_SHEET_WIDTH)}::float8 AS "sheetWidth16ths",
               ${sql.literal(ORDER_SHEET_LENGTH)}::float8 AS "sheetLength16ths",
               coalesce(ceil(w.quantity * ${sql.literal(PIECES_PER_BOX)}
                    / (greatest(coalesce(v.number_out_deckle, 1)
                                * coalesce(v.number_out_chop, 1), 1)
                       * ${sql.literal(PRESS_PER_ORDER_SHEET)})), 0)::float8 AS sheets,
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
        LEFT JOIN supplier_materials rsm ON rsm.id = v.supplier_material_id
        LEFT JOIN materials rmm ON rmm.id = rsm.material_id
        LEFT JOIN parts rsp ON rsp.id = v.stock_board_part_id
        LEFT JOIN materials rsg ON rsg.id = rsp.material_id
        LEFT JOIN roll_grades g ON g.active AND v.id IS NOT NULL AND NOT v.bought_in
          AND lower(g.code) = lower(coalesce(rmm.grade, rsg.grade, rsp.roll_grade))
        WHERE w.wo_no IN ${sql.in(woNos)}
      `.pipe(Effect.flatMap(decodeFacts));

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
  `.pipe(Effect.flatMap(decodePlans));

type Plan = typeof PlanRow.Type;
type Facts = typeof JobFactsRow.Type;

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
  const sheetWidthIn = facts?.sheetWidth16ths ? facts.sheetWidth16ths / 16 : null;
  const sheetLengthIn = facts?.sheetLength16ths ? facts.sheetLength16ths / 16 : null;
  if (!facts || sheetWidthIn === null || sheetLengthIn === null) {
    return {
      worked: plans.map((plan): Worked => ({ plan, figures: null })),
      shortSheets: 0,
    };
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

/**
 * Feet held on each roll by open jobs' unused plans: palletId → each job's planned feet. Each
 * job's feet are worked out against what its rolls hold (other jobs' holds aside).
 */
export const rollHolds = Effect.fn("jobRolls.holds")(
  function* (sql: SqlClient.SqlClient) {
    const plans = (yield* planRows(sql, null)).filter((p) => p.usedOn === null);
    const byJob = byWoNo(plans);
    const facts = new Map((yield* jobFacts(sql, [...byJob.keys()])).map((f) => [f.woNo, f]));
    const holds = new Map<
      number,
      Array<{ woNo: number; linFt: number; lbs: number; widthIn: number }>
    >();
    for (const [woNo, own] of byJob) {
      const { worked } = workJob(facts.get(woNo), usedOf(facts.get(woNo)), own, rollLinFt);
      for (const w of worked) {
        const linFt = heldOf(w);
        const list = holds.get(w.plan.palletId) ?? [];
        list.push({
          woNo,
          linFt,
          lbs: linFtToLbs(linFt, w.plan.widthIn, w.plan.lbPerMsf),
          widthIn: w.plan.widthIn,
        });
        holds.set(w.plan.palletId, list);
      }
    }
    return holds;
  },
  Effect.catchTag("SqlError", Effect.die),
  Effect.catchTag("SchemaError", Effect.die),
);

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
  `.pipe(Effect.flatMap(decodeRolls));

/** Job `woNo`'s rolls: its plans, the rolls used, and the rolls it could run off. */
export const loadJobRolls = Effect.fn("jobRolls.load")(
  function* (sql: SqlClient.SqlClient, woNo: number) {
    const [facts] = yield* jobFacts(sql, [woNo]);
    if (!facts) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
    const all = yield* planRows(sql, woNo);
    const open = all.filter((p) => p.usedOn === null && OPEN.includes(p.jobStatus));
    // Feet other jobs hold on each roll.
    const others = new Map<number, number>();
    {
      const byJob = byWoNo(open.filter((p) => p.woNo !== woNo));
      const otherFacts = new Map((yield* jobFacts(sql, [...byJob.keys()])).map((f) => [f.woNo, f]));
      for (const [other, own] of byJob) {
        const { worked } = workJob(
          otherFacts.get(other),
          usedOf(otherFacts.get(other)),
          own,
          rollLinFt,
        );
        for (const w of worked) {
          others.set(w.plan.palletId, (others.get(w.plan.palletId) ?? 0) + heldOf(w));
        }
      }
    }
    const freeTo = (p: { palletId: number; lbs: number; widthIn: number; lbPerMsf: number }) =>
      Math.max(0, rollLinFt(p) - (others.get(p.palletId) ?? 0));

    const mine = all.filter((p) => p.woNo === woNo);
    const unused = mine.filter((p) => p.usedOn === null);
    const sheetWidthIn = facts.sheetWidth16ths ? facts.sheetWidth16ths / 16 : null;
    const sheetLengthIn = facts.sheetLength16ths ? facts.sheetLength16ths / 16 : null;
    const issued = usedOf(facts);
    const { worked, shortSheets } = workJob(facts, issued, unused, freeTo);

    const toPlan = (w: Worked) => {
      const f = w.figures;
      const p = w.plan;
      return new JobRollPlan({
        id: p.id,
        palletId: p.palletId,
        partNo: p.partNo,
        grade: p.grade,
        widthIn: r3(p.widthIn),
        locationCode: p.locationCode,
        rollLinFt: r1(rollLinFt(p)),
        heldElsewhereLinFt: r1(others.get(p.palletId) ?? 0),
        across: f?.across ?? null,
        turned: f?.turned ?? false,
        cutIn: f?.cutIn ?? null,
        cuts: f?.cuts ?? 0,
        trimIn: f && f.trimIn !== null ? r3(f.trimIn) : null,
        sheets: f?.sheets ?? 0,
        linFt: r1(heldOf(w)),
        typed: p.linFt !== null,
        calculatedLinFt: r1(f?.calculatedLinFt ?? 0),
        wasteLinFt: r1(f?.wasteLinFt ?? 0),
        short: f?.short ?? false,
        usedOn: p.usedOn,
        usedLinFt: p.usedLinFt,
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
          palletId: r.palletId,
          partNo: r.partNo,
          widthIn: r3(r.widthIn),
          locationCode: r.locationCode,
          receivedOn: r.receivedOn,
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
  },
  Effect.catchTag("SqlError", Effect.die),
  Effect.catchTag("SchemaError", Effect.die),
);

const jobState = (woNo: number, message: string) =>
  new InvalidState({ entity: "WorksOrder", key: String(woNo), message });

/** Locks an open job for a change to its rolls. */
const lockOpenJob = Effect.fn("jobRolls.lockOpenJob")(
  function* (sql: SqlClient.SqlClient, woNo: number) {
    const rows = yield* sql`
    SELECT wo_no AS id, status FROM works_orders WHERE wo_no = ${woNo} FOR UPDATE
  `.pipe(
      Effect.flatMap(
        Schema.decodeUnknownEffect(
          Schema.Array(Schema.Struct({ id: Schema.Int, status: Schema.String })),
        ),
      ),
    );
    const [job] = rows;
    if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
    if (!OPEN.includes(job.status)) return yield* jobState(woNo, `job is ${job.status}`);
  },
  Effect.catchTag("SqlError", Effect.die),
  Effect.catchTag("SchemaError", Effect.die),
);

/** Plans a roll for an open job, or changes a plan's roll or feet. */
export const planJobRoll = Effect.fn("jobRolls.plan")(
  function* (sql: SqlClient.SqlClient, input: PlanJobRollInput) {
    yield* Effect.gen(function* () {
      yield* lockOpenJob(sql, input.woNo);
      const [facts] = yield* jobFacts(sql, [input.woNo]);
      if (!facts?.grade) {
        return yield* jobState(input.woNo, "the job's board is not a roll grade");
      }
      const [pallet] = yield* sql`
      SELECT pl.id, p.kind, coalesce(p.roll_grade, '') AS grade, pl.quantity::float8 AS lbs,
             pl.works_order_no AS "worksOrderNo"
      FROM pallets pl JOIN parts p ON p.id = pl.part_id
      WHERE pl.id = ${input.palletId}
    `.pipe(Effect.flatMap(decodePallet));
      if (!pallet) return yield* new NotFound({ entity: "Pallet", key: String(input.palletId) });
      if (pallet.kind !== "roll") {
        return yield* new ValidationFailed({ message: `#${pallet.id} is not a roll` });
      }
      if (!sameGrade(pallet.grade, facts.grade)) {
        return yield* new ValidationFailed({
          message: `Roll #${pallet.id} is ${pallet.grade}; the job runs off ${facts.grade}`,
        });
      }
      if (!(pallet.lbs > 0)) {
        return yield* new ValidationFailed({ message: `Roll #${pallet.id} has nothing left` });
      }
      if (pallet.worksOrderNo !== null && pallet.worksOrderNo !== input.woNo) {
        return yield* new InvalidState({
          entity: "Pallet",
          key: String(pallet.id),
          message: `roll is allocated to job ${pallet.worksOrderNo}`,
        });
      }
      const linFt = input.linFt ?? null;
      // The roll already planned for the job (unused): that plan changes instead.
      const [same] = yield* sql`
      SELECT id FROM job_rolls
      WHERE wo_no = ${input.woNo} AND pallet_id = ${pallet.id} AND used_at IS NULL
    `.pipe(Effect.flatMap(decodeIds));
      if (input.planId !== undefined) {
        const [owned] = yield* sql`
        SELECT jr.id, jr.wo_no AS "woNo", jr.used_at IS NOT NULL AS used, w.status
        FROM job_rolls jr JOIN works_orders w ON w.wo_no = jr.wo_no
        WHERE jr.id = ${input.planId}
        FOR UPDATE OF jr
      `.pipe(Effect.flatMap(decodeOwned));
        if (!owned || owned.woNo !== input.woNo) {
          return yield* new NotFound({ entity: "JobRoll", key: String(input.planId) });
        }
        if (owned.used) {
          return yield* new InvalidState({
            entity: "JobRoll",
            key: String(owned.id),
            message: "the roll has been used; book a correction on Roll stock",
          });
        }
        if (same && same.id !== owned.id) {
          // Moved onto a roll the job already has: the two become one.
          yield* sql`DELETE FROM job_rolls WHERE id = ${owned.id}`;
          yield* sql`
          UPDATE job_rolls SET lin_ft = ${linFt}, updated_at = now() WHERE id = ${same.id}
        `;
        } else {
          yield* sql`
          UPDATE job_rolls SET pallet_id = ${pallet.id}, lin_ft = ${linFt}, updated_at = now()
          WHERE id = ${owned.id}
        `;
        }
      } else if (same) {
        yield* sql`UPDATE job_rolls SET lin_ft = ${linFt}, updated_at = now() WHERE id = ${same.id}`;
      } else {
        yield* sql`
        INSERT INTO job_rolls ${sql.insert({ wo_no: input.woNo, pallet_id: pallet.id, lin_ft: linFt })}
      `;
      }
    }).pipe(sql.withTransaction);
    return yield* loadJobRolls(sql, input.woNo);
  },
  Effect.catchTag("SqlError", Effect.die),
  Effect.catchTag("SchemaError", Effect.die),
);

/** Takes an unused roll off its job's plan. */
export const removeJobRoll = Effect.fn("jobRolls.remove")(
  function* (sql: SqlClient.SqlClient, planId: number) {
    const woNo = yield* Effect.gen(function* () {
      const [owned] = yield* sql`
      SELECT jr.id, jr.wo_no AS "woNo", jr.used_at IS NOT NULL AS used, w.status
      FROM job_rolls jr JOIN works_orders w ON w.wo_no = jr.wo_no
      WHERE jr.id = ${planId}
      FOR UPDATE OF jr
    `.pipe(Effect.flatMap(decodeOwned));
      if (!owned) return yield* new NotFound({ entity: "JobRoll", key: String(planId) });
      if (owned.used) {
        return yield* new InvalidState({
          entity: "JobRoll",
          key: String(planId),
          message: "the roll has been used; book a correction on Roll stock",
        });
      }
      yield* sql`DELETE FROM job_rolls WHERE id = ${planId}`;
      return owned.woNo;
    }).pipe(sql.withTransaction);
    return yield* loadJobRolls(sql, woNo);
  },
  Effect.catchTag("SqlError", Effect.die),
  Effect.catchTag("SchemaError", Effect.die),
);

/** Sets an open job's set-up waste, linear feet added to its first roll. */
export const setJobRollWaste = Effect.fn("jobRolls.setWaste")(
  function* (sql: SqlClient.SqlClient, woNo: number, wasteLinFt: number) {
    yield* Effect.gen(function* () {
      yield* lockOpenJob(sql, woNo);
      yield* sql`UPDATE works_orders SET roll_waste_ft = ${r1(wasteLinFt)} WHERE wo_no = ${woNo}`;
    }).pipe(sql.withTransaction);
    return yield* loadJobRolls(sql, woNo);
  },
  Effect.catchTag("SqlError", Effect.die),
);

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
      `.pipe(Effect.flatMap(decodeIds));
      if (any.length === 0) return [] as ReadonlyArray<RollToUse>;
    }
    const job = yield* loadJobRolls(sql, woNo);
    const byPlan = new Map(given.map((g) => [g.planId, g.linFt]));
    for (const g of given) {
      if (!job.plans.some((p) => p.id === g.planId)) {
        return yield* new ValidationFailed({
          message: `Roll plan ${g.planId} is not a roll still planned for job ${woNo}`,
        });
      }
    }
    const lbOf = new Map(
      (yield* planRows(sql, woNo)).filter((p) => p.woNo === woNo).map((p) => [p.id, p]),
    );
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
      const row = lbOf.get(plan.id)!;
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
  Effect.catchTag("SchemaError", Effect.die),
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
