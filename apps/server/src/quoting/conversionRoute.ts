import {
  ConversionStep,
  type SpecRouteOpInput,
  type StepMachineChoice,
  ValidationFailed,
} from "@rl-one/domain";
import {
  type MachineSlot,
  machineSlotOf,
  type QuotedOutsideWork,
  type QuotingContext,
  r2,
  type SpecDraft,
  type SpecRouteDraft,
  withRateMachine,
} from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import { outsideMachine } from "../production/outsideMachine.ts";
import { actorId } from "../shared/Actor.ts";
import type { QuoteEngines } from "./QuoteEngines.ts";

/**
 * A quote's steps on RL One's machines (docs/quoting.md, "Machines for quoted steps"): shared by
 * converting a quote and by adding the steps an earlier conversion left off the route.
 */

const finiteNonNeg = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0);

/** What a machine picked for a step is sent under: its rate, or its own words without one. */
const stepOf = (r: SpecRouteDraft) => r.machineKey || r.label;

/** The machines a step can go on. */
export const activeMachines = (sql: SqlClient.SqlClient) =>
  sql<{ code: string }>`SELECT code FROM machines WHERE active`.pipe(
    Effect.map((rows): ReadonlySet<string> => new Set(rows.map((m) => m.code))),
    Effect.orDie,
  );

/** The machines picked, by step; refused when one is not a machine RL One has. */
export const pickedMachines = Effect.fn("pickedMachines")(function* (
  choices: ReadonlyArray<StepMachineChoice> | undefined,
  known: ReadonlySet<string>,
) {
  for (const c of choices ?? []) {
    if (!known.has(c.machineCode)) {
      return yield* new ValidationFailed({
        message: `${c.machineCode} is not an active machine: pick another for the step`,
      });
    }
  }
  return new Map((choices ?? []).map((c) => [c.step, c.machineCode]));
});

/**
 * The draft with every step's machine: the one picked for it, else its rate's. `routed` says a
 * step is on the route already, so a machine picked for another step on the same rate is not for it.
 */
export const withMachines = (
  draft: SpecDraft,
  known: ReadonlySet<string>,
  picked: ReadonlyMap<string, string>,
  routed: (step: SpecRouteDraft) => boolean = () => false,
): SpecDraft => {
  const route = (steps: ReadonlyArray<SpecRouteDraft>) =>
    steps.map((r) => {
      // Setup's machine codes are upper case; one typed on Quoting rates may not be.
      const own = r.machineCode?.trim().toUpperCase() || null;
      const keeps = own !== null && known.has(own) && routed(r);
      const machineCode = keeps ? own : (picked.get(stepOf(r)) ?? own);
      return { ...r, machineCode };
    });
  return {
    ...draft,
    route: route(draft.route),
    ...(draft.kit
      ? {
          kit: {
            ...draft.kit,
            route: route(draft.kit.route),
            pieces: draft.kit.pieces.map((p) => ({ ...p, route: route(p.route) })),
          },
        }
      : {}),
  };
};

export const isRouted = (r: SpecRouteDraft, known: ReadonlySet<string>) =>
  r.machineCode !== null && known.has(r.machineCode);

/**
 * The shop's operation for stripping, when Codes has one. A quote strips waste by hand as a step of
 * its own, often on the machine that cut it: under that machine's usual operation the job would have
 * the same step twice, on paper and on the tablet.
 */
export const strippingOperation = (sql: SqlClient.SqlClient) =>
  sql<{ code: string }>`
    SELECT code FROM reference_codes
    WHERE kind = 'operation' AND active AND description ~* '\\mstrip'
    ORDER BY sort_order, code LIMIT 1
  `.pipe(
    Effect.map((rows) => rows[0]?.code),
    Effect.orDie,
  );

/** A step as the item's route keeps it, but for its number. */
export const routeOpOf = (
  r: SpecRouteDraft & { readonly machineCode: string },
  numberUp: number,
  processes: ReadonlySet<string>,
  stripping?: string | undefined,
): Omit<SpecRouteOpInput, "seq"> => ({
  machineCode: r.machineCode,
  ...(stripping !== undefined && /^hand strip/i.test(r.label) ? { operationCode: stripping } : {}),
  ...(r.piece ? { piece: r.piece } : {}),
  // A supplier does it: the step is outwork, not time on our machine.
  ...(r.outsideProcessCode && processes.has(r.outsideProcessCode)
    ? { outsideProcessCode: r.outsideProcessCode }
    : {}),
  setupMinutes: Math.round(finiteNonNeg(r.setupMinutes)),
  // An item's run speed is blanks per hour; a sheet makes `numberUp` blanks.
  runSpeed: r2(finiteNonNeg(r.basis === "sheets" ? r.runPerHour * numberUp : r.runPerHour)),
  operators: Math.round(finiteNonNeg(r.operators)),
});

/** Work done on the sheet before anything of ours. */
const FIRST: ReadonlyArray<string> = ["PRINT", "LAMINATE"];
/**
 * What a cut blank goes on to, and what a finished box does: a step of either comes after. Whole
 * words: the AOpack makes the box, it does not pack it.
 */
const AFTER_CUTTING = /glu|stitch|tap(e|ing)|assembl|strip|insert|fold/i;
const PACKING =
  /\b(?<!\bAO[- ])((hand|re)?pack(s|ed|ing)?|band(s|ed|ing)?|bundl(e|es|ed|ing)|pallet\w*|(stretch|shrink)[- ]?wrap\w*|wrap(ped|ping)|ship(s|ped|ping)?)\b/i;

/**
 * A quote's route with its outside work in it, as steps a supplier does (docs/quoting.md, "Outside
 * work and bought-in parts"): printing and laminating before ours, die cutting before the blanks
 * are glued or assembled, the rest before the boxes are packed. The planner can move them.
 */
export const withOutsideSteps = Effect.fn("conversionRoute.withOutsideSteps")(function* (
  sql: SqlClient.SqlClient,
  steps: ReadonlyArray<{ readonly label: string; readonly op: Omit<SpecRouteOpInput, "seq"> }>,
  work: ReadonlyArray<QuotedOutsideWork>,
) {
  const first: Array<Omit<SpecRouteOpInput, "seq">> = [];
  const route: Array<{ readonly label: string; readonly op: Omit<SpecRouteOpInput, "seq"> }> = [
    ...steps,
  ];
  const ours = steps.map((s) => s.op.machineCode);
  for (const w of work) {
    const machine = yield* outsideMachine(
      sql,
      w.process,
      ours.length === 0 ? sql`NULL::int` : sql`(CASE WHEN m.code IN ${sql.in(ours)} THEN 1 END)`,
    ).pipe(Effect.orDie);
    if (machine === null) continue;
    // A machine only standing in for a supplier's work does not say what the work is.
    const op = {
      machineCode: machine.code,
      outsideProcessCode: w.process,
      ...(machine.does ? {} : { operationCode: null }),
    } as Omit<SpecRouteOpInput, "seq">;
    if (FIRST.includes(w.process)) {
      first.push(op);
      continue;
    }
    const at = route.findIndex(
      (s) => PACKING.test(s.label) || (w.process === "DIECUT" && AFTER_CUTTING.test(s.label)),
    );
    route.splice(at < 0 ? route.length : at, 0, { label: "", op });
  }
  return [...first, ...route.map((s) => s.op)].map((op, i) => ({ seq: (i + 1) * 10, ...op }));
});

export const conversionSteps = (
  ratesKey: string,
  steps: ReadonlyArray<SpecRouteDraft>,
  known: ReadonlySet<string>,
): ReadonlyArray<ConversionStep> =>
  steps.map(
    (r) =>
      new ConversionStep({
        label: r.label,
        machineCode: r.machineCode,
        problem:
          r.machineCode === null
            ? "no_machine"
            : known.has(r.machineCode)
              ? null
              : "unknown_machine",
        step: stepOf(r),
        remembered: machineSlotOf(ratesKey, r.machineKey) !== null,
      }),
  );

/**
 * Puts the machines picked for steps on their rates, so the next quote's steps go on the route
 * by themselves. Only a rate that names no machine RL One has is given one; one somebody chose is
 * never changed. A change to the rates waiting for its day gets it too, or it would take it off
 * again. Joins the caller's transaction.
 */
export const rememberMachines = Effect.fn("rememberMachines")(function* (
  sql: SqlClient.SqlClient,
  engines: QuoteEngines["Service"],
  ctx: QuotingContext,
  ratesKey: string,
  picked: ReadonlyMap<string, string>,
  known: ReadonlySet<string>,
) {
  const byTable = new Map<string, Array<readonly [MachineSlot, string]>>();
  for (const [step, code] of picked) {
    const slot = machineSlotOf(ratesKey, step);
    if (slot) byTable.set(slot.ratesKey, [...(byTable.get(slot.ratesKey) ?? []), [slot, code]]);
  }
  const replaces = (now: string) => now === "" || !known.has(now);
  for (const [key, slots] of [...byTable].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const inUse = engines.ratesOf(key, ctx);
    const put = (table: unknown, only: (slot: MachineSlot) => boolean) =>
      slots
        .filter(([slot]) => only(slot))
        .reduce((t, [slot, code]) => withRateMachine(t, inUse, slot, code, replaces), table);
    const [row] = yield* sql<{ value: unknown }>`
      SELECT value FROM quoting_rates WHERE rates_key = ${key} FOR UPDATE
    `;
    // Nobody has saved this table: it is priced on placeholder figures, and says so.
    if (row === undefined || Object.keys(Object(row.value)).length === 0) continue;
    const value = put(row.value, () => true);
    if (value !== row.value) {
      yield* sql`
        UPDATE quoting_rates
        SET value = ${JSON.stringify(value)}::jsonb, updated_at = now(),
            updated_by = ${yield* actorId}
        WHERE rates_key = ${key}
      `;
    }
    const waiting = yield* sql<{ id: number; changes: Record<string, unknown> }>`
      SELECT id, changes FROM quoting_rates_scheduled WHERE rates_key = ${key} FOR UPDATE
    `;
    for (const w of waiting) {
      // Only the parts it changes: what it leaves out it does not touch.
      const changes = put(w.changes, (slot) => slot.at in w.changes);
      if (changes === w.changes) continue;
      yield* sql`
        UPDATE quoting_rates_scheduled SET changes = ${JSON.stringify(changes)}::jsonb
        WHERE id = ${w.id}
      `;
    }
  }
}, Effect.orDie);
