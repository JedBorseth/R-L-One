import {
  type IsoDate,
  type JobBoardStatus,
  type MachineSchedule,
  PlanHoursDay,
  type ScheduledOperation,
  type UnplannedOperation,
} from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vitest";
import { hoursByLine } from "../src/components/planning/hours";
import {
  buildBoard,
  buildLanes,
  bulkMoves,
  checkDrop,
  flagsOf,
  fromScheduled,
  fromUnplanned,
  isMonday,
  landsOn,
  laneDropDay,
  lanePosition,
  mondayOf,
  moveIsIn,
  noSpeedWork,
  type PendingMove,
  type PlanItem,
  planningLines,
  readyToRun,
  stepsOnLine,
  workingDaysLater,
} from "../src/components/planning/model";
import { addSeen, isTicked, nothingSeen, seenAs } from "../src/components/planning/seen-steps";
import { together } from "../src/components/planning/together";
import { machine } from "./support/planning.ts";

const job = {
  woNo: 1,
  seq: 10,
  operationCode: null,
  plannedQty: 1000,
  bookedQty: 0,
  remainingQty: 1000,
  estimatedHours: 2,
  jobStatus: "open",
  jobDueOn: "2033-03-10",
  orderNo: null,
  lineNo: null,
  customerCode: "ZZ1",
  customerName: "ZZ Customer",
  partNo: "ZZ-1",
  description: "",
  previousMachineCode: null,
  previousPlannedOn: null,
} as const;

const planned = (
  operationId: number,
  machineCode: string,
  plannedOn: string,
  patch: Partial<Record<keyof ScheduledOperation, unknown>> = {},
): ScheduledOperation =>
  ({
    ...job,
    operationId,
    woNo: operationId,
    machineCode,
    plannedOn,
    sequenceOnDay: null,
    dateLocked: false,
    completedAt: null,
    late: false,
    ...patch,
  }) as unknown as ScheduledOperation;

const unplanned = (
  operationId: number,
  machineCode: string,
  patch: Partial<Record<keyof UnplannedOperation, unknown>> = {},
) =>
  ({
    ...job,
    operationId,
    woNo: operationId,
    machineCode,
    jobSheetPrinted: false,
    ...patch,
  }) as unknown as UnplannedOperation;

// Week of Monday 2033-03-07; the Jumbo (JSP) carries JMP, GL1 stands alone, LAM has no work.
const machines = [
  machine("JSP", { isPlanningResource: true, planningSeq: 1, operationCode: "PRI" }),
  machine("JMP", { planningResourceCode: "JSP", operationCode: "PRI" }),
  machine("GL1", { isPlanningResource: true, planningSeq: 2, operationCode: "GLU" }),
  machine("ROT", { isPlanningResource: true, planningSeq: 3, operationCode: "DIE" }),
  machine("PFB", { isPlanningResource: true, planningSeq: 4, operationCode: "DIE" }),
  machine("LAM"),
];
const byCode = new Map(machines.map((m) => [m.code, m]));

const schedule = (operations: ReadonlyArray<ScheduledOperation>): MachineSchedule =>
  ({
    from: "2033-03-07",
    to: "2033-03-13",
    operations,
    days: ["JSP", "GL1", "ROT", "PFB"].flatMap((machineCode) =>
      ["07", "08", "09", "10", "11", "12", "13"].map((d) => ({
        machineCode,
        day: `2033-03-${d}`,
        operationCount: 0,
        plannedHours: 0,
        // Closed Mondays and weekends.
        capacityHours: ["07", "12", "13"].includes(d) ? 0 : 9.5,
      })),
    ),
  }) as unknown as MachineSchedule;

type Board = Parameters<typeof buildBoard>[0];

/** What a screen loads: the week of the schedule, the drawer and the moves not yet saved. */
const loaded = (
  operations: ReadonlyArray<ScheduledOperation>,
  { today = "2033-03-01", unplanned = [], pending = new Map() }: Partial<Board> = {},
) => ({
  today,
  machines,
  schedule: schedule(operations),
  unplanned,
  pending,
  showAllMachines: false,
});
const board = (...args: Parameters<typeof loaded>) =>
  buildBoard({ weekOf: "2033-03-07", ...loaded(...args) });
const lanes = (...args: Parameters<typeof loaded>) => buildLanes(loaded(...args));

/** A card dropped on a day, by its step. */
const dropped = (move: PendingMove) => new Map([[move.operationId, move]]);

const ids = (items: ReadonlyArray<PlanItem>) => items.map((i) => i.operationId);
const byRow = <T extends { readonly code: string }>(rows: ReadonlyArray<T>, code: string) =>
  rows.find((r) => r.code === code)!;
const cellOf = (b: ReturnType<typeof board>, code: string, day: string) =>
  byRow(b.rows, code).cells.find((c) => c.day === day)!;

describe("weeks", () => {
  it("finds the Monday of a week", () => {
    expect(mondayOf("2033-03-09")).toBe("2033-03-07");
    expect(mondayOf("2033-03-13")).toBe("2033-03-07");
    expect(mondayOf("2033-03-07")).toBe("2033-03-07");
    expect(isMonday("2033-03-07")).toBe(true);
    expect(isMonday("2033-03-08")).toBe(false);
    expect(isMonday("nonsense")).toBe(false);
  });
});

describe("buildBoard", () => {
  it("groups carried machines on their planning resource, in run order", () => {
    const b = board([
      planned(1, "JSP", "2033-03-08", { sequenceOnDay: 2 }),
      planned(2, "JMP", "2033-03-08", { sequenceOnDay: 1 }),
      planned(3, "GL1", "2033-03-09"),
    ]);
    // Planning resources and machines with work; LAM (no work, not a resource) has no row.
    expect(b.rows.map((r) => r.code)).toEqual(["JSP", "GL1", "ROT", "PFB"]);
    expect(b.rows[0]!.machines.map((m) => m.code)).toEqual(["JSP", "JMP"]);
    expect(ids(cellOf(b, "JSP", "2033-03-08").items)).toEqual([2, 1]);
    expect(b.rows[0]!.plannedHours).toBe(4);
    // Weekends with no hours and no work are left off; the closed Monday stays.
    expect(b.days).toEqual(["2033-03-07", "2033-03-08", "2033-03-09", "2033-03-10", "2033-03-11"]);
  });

  it("puts unplanned operations in the drawer, earliest due first", () => {
    const b = board([], {
      unplanned: [
        unplanned(7, "LAM", { jobDueOn: "2033-03-20" }),
        unplanned(8, "GL1", { jobDueOn: "2033-03-09" }),
      ],
    });
    expect(ids(b.unplanned)).toEqual([8, 7]);
    // A machine with work in the drawer gets a row.
    expect(b.rows.map((r) => r.code)).toContain("LAM");
    expect(byRow(b.rows, "GL1").unplannedCount).toBe(1);
  });

  it("shows a pending move where it was dropped", () => {
    const b = board([planned(1, "JSP", "2033-03-08", { sequenceOnDay: 1 })], {
      unplanned: [unplanned(9, "JSP")],
      pending: dropped({
        operationId: 9,
        machineCode: "JSP",
        plannedOn: "2033-03-08",
        position: 0,
      }),
    });
    expect(b.unplanned).toEqual([]);
    expect(ids(cellOf(b, "JSP", "2033-03-08").items)).toEqual([9, 1]);
  });

  it("keeps operations planned before the week in Behind only for this week or earlier", () => {
    const at = (today: string) => board([planned(4, "GL1", "2033-03-02")], { today });
    const current = at("2033-03-08");
    expect(current.showBehind).toBe(true);
    expect(ids(byRow(current.rows, "GL1").behind)).toEqual([4]);
    const ahead = at("2033-02-01");
    expect(ahead.showBehind).toBe(false);
    expect(ahead.rows.find((r) => r.code === "GL1")?.behind ?? []).toEqual([]);
  });
});

describe("checkDrop", () => {
  const { rows } = board([]);
  const drop = (from: string, patch: Parameters<typeof unplanned>[2], onto: string) =>
    checkDrop(fromUnplanned(unplanned(1, from, patch)), byRow(rows, onto), byCode);

  it("keeps the machine on its own resource", () => {
    expect(drop("JMP", { operationCode: "PRI" }, "JSP")).toEqual({ ok: true, machineCode: "JMP" });
  });

  it("moves to the row's machine for the same operation", () => {
    expect(drop("ROT", { operationCode: "DIE" }, "PFB")).toEqual({ ok: true, machineCode: "PFB" });
  });

  it("refuses another operation, and a machine change once booked", () => {
    expect(drop("GL1", { operationCode: "GLU" }, "JSP")).toMatchObject({
      ok: false,
      reason: expect.stringContaining("press Change machine on the step"),
    });
    expect(drop("ROT", { operationCode: "DIE", bookedQty: 10 }, "PFB")).toMatchObject({
      ok: false,
    });
  });
});

describe("flagsOf", () => {
  const base = fromUnplanned(unplanned(1, "GL1")); // due 2033-03-10

  it.each([
    ["on time", { plannedOn: "2033-03-08" }, "2033-03-01", []],
    ["behind", { plannedOn: "2033-02-28" }, "2033-03-01", ["behind"]],
    ["after due", { plannedOn: "2033-03-12" }, "2033-03-01", ["after-due"]],
    ["overdue", { plannedOn: "2033-03-12" }, "2033-03-11", ["overdue"]],
    [
      "before the previous operation",
      { plannedOn: "2033-03-08", previousPlannedOn: "2033-03-09" },
      "2033-03-01",
      ["before-previous"],
    ],
  ])("flags a step %s", (_, patch, today, flags) => {
    expect(flagsOf({ ...base, ...patch }, today)).toEqual(flags);
  });
});

describe("buildLanes", () => {
  it("puts a line's machines in one lane, by day and then run order", () => {
    const l = lanes([
      planned(1, "JMP", "2033-03-09", { sequenceOnDay: 1 }),
      planned(2, "JSP", "2033-03-08", { sequenceOnDay: 2 }),
      planned(3, "JSP", "2033-03-08", { sequenceOnDay: 1 }),
      planned(4, "GL1", "2033-03-10"),
    ]);
    expect(l.lanes.map((lane) => lane.code)).toEqual(["JSP", "GL1", "ROT", "PFB"]);
    const jsp = l.lanes[0];
    expect(jsp?.machines.map((m) => m.code)).toEqual(["JSP", "JMP"]);
    expect(ids(jsp!.items)).toEqual([3, 2, 1]);
    expect(jsp?.plannedHours).toBe(6);
    expect(jsp?.days.get("2033-03-08")).toEqual({
      plannedHours: 4,
      capacityHours: 9.5,
      catchUp: false,
    });
    // Days with no work still carry their hours, for the day picker.
    expect(jsp?.days.get("2033-03-11")?.capacityHours).toBe(9.5);
    expect(jsp?.days.get("2033-03-12")?.capacityHours).toBe(0);
  });

  it("keeps unplanned work in the drawer and counts it on its lane", () => {
    const l = lanes([], {
      unplanned: [unplanned(5, "JMP"), unplanned(6, "GL1", { jobDueOn: "2033-03-02" })],
    });
    expect(ids(l.unplanned)).toEqual([6, 5]);
    expect(byRow(l.lanes, "JSP")).toMatchObject({ unplannedCount: 1, items: [] });
  });

  it("shows a move at once, where it was dropped", () => {
    const l = lanes(
      [
        planned(1, "JSP", "2033-03-08", { sequenceOnDay: 1 }),
        planned(2, "JSP", "2033-03-08", { sequenceOnDay: 2 }),
      ],
      {
        unplanned: [unplanned(9, "JSP")],
        pending: dropped({
          operationId: 9,
          machineCode: "JSP",
          plannedOn: "2033-03-08",
          position: 1,
        }),
      },
    );
    expect(ids(l.lanes[0]!.items)).toEqual([1, 9, 2]);
    expect(l.unplanned).toEqual([]);
  });
});

describe("landsOn", () => {
  const load = (capacityHours: number, catchUp = false) => ({ capacityHours, catchUp });
  const days = new Map([
    ["2033-03-11", load(0)],
    ["2033-03-12", load(0)],
    ["2033-03-13", load(0)],
    ["2033-03-14", load(8, true)],
    ["2033-03-15", load(9.5)],
    ["2033-03-16", load(0)],
  ]);

  it("is the day itself when open, a catch-up day too, else the next normal day", () => {
    expect(landsOn(days, "2033-03-15")).toBe("2033-03-15");
    expect(landsOn(days, "2033-03-14")).toBe("2033-03-14");
    expect(landsOn(days, "2033-03-11")).toBe("2033-03-15");
  });

  it("is not guessed past the days fetched", () => {
    expect(landsOn(days, "2033-03-16")).toBeNull();
    expect(landsOn(days, "2033-04-01")).toBeNull();
  });
});

describe("dropping in a lane", () => {
  const lane = lanes(
    [
      planned(1, "JSP", "2033-03-08", { sequenceOnDay: 1 }),
      planned(2, "JSP", "2033-03-08", { sequenceOnDay: 2 }),
      planned(3, "JSP", "2033-03-10", { sequenceOnDay: 1 }),
    ],
    { unplanned: [unplanned(9, "JSP")] },
  ).lanes[0]!;

  it("suggests the day of the card it was dropped on, or above it, never before today", () => {
    expect(laneDropDay(lane, 9, 3, "2033-03-01")).toBe("2033-03-10");
    expect(laneDropDay(lane, 9, null, "2033-03-01")).toBe("2033-03-10");
    expect(laneDropDay(lane, 9, 2, "2033-03-01")).toBe("2033-03-08");
    expect(laneDropDay(lane, 9, 2, "2033-03-09")).toBe("2033-03-09");
    expect(laneDropDay({ items: [] }, 9, null, "2033-03-01")).toBe("2033-03-01");
  });

  it("keeps the place it was dropped when the day chosen is the day there", () => {
    // In front of job 2, on job 2's day: between 1 and 2.
    expect(lanePosition(lane, 9, 2, "2033-03-08")).toBe(1);
    // In front of job 3 (the 10th), but the 8th chosen: after job 2, the card above.
    expect(lanePosition(lane, 9, 3, "2033-03-08")).toBe(2);
    // At the end, on the 10th: after job 3.
    expect(lanePosition(lane, 9, null, "2033-03-10")).toBe(1);
    // Another day: last in that day.
    expect(lanePosition(lane, 9, 2, "2033-03-09")).toBeUndefined();
    // Job 1 moved in front of job 2 on its own day stays first.
    expect(lanePosition(lane, 1, 2, "2033-03-08")).toBe(0);
  });
});

describe("moving several steps", () => {
  const line = (code: string) => planningLines(machines).find((l) => l.code === code)!;
  const plan = schedule([
    planned(1, "ROT", "2033-03-10", { operationCode: "DIE", sequenceOnDay: 2 }),
    planned(2, "ROT", "2033-03-10", { operationCode: "DIE", sequenceOnDay: 1 }),
    planned(3, "ROT", "2033-03-08", { operationCode: "DIE" }),
    planned(4, "ROT", "2033-03-11", { operationCode: "DIE", bookedQty: 5 }),
    planned(5, "ROT", "2033-03-11", { operationCode: "DIE", completedAt: new Date() }),
    planned(6, "JMP", "2033-03-09"),
  ]);
  const steps = stepsOnLine(plan, "ROT", "2033-03-09", "2033-03-31", machines);

  it("lists what is still to do on the line from the day, in run order", () => {
    expect(ids(steps)).toEqual([2, 1, 4]);
    // A machine planned on another line is on that one.
    expect(
      stepsOnLine(plan, "JSP", "2033-03-07", "2033-03-31", machines).map((i) => i.machineCode),
    ).toEqual(["JMP"]);
  });

  it("moves them to another machine on their own days, leaving out what can't go", () => {
    const moves = bulkMoves({
      items: steps,
      line: line("PFB"),
      day: { kind: "keep" },
      schedule: plan,
      machines,
    });
    // Step 4 has bookings on ROT, so it stays there.
    expect(moves).toEqual(
      [2, 1].map((operationId) => ({
        operationId,
        plannedOn: "2033-03-10",
        machineCode: "PFB",
        was: { plannedOn: "2033-03-10", machineCode: "ROT" },
      })),
    );
  });

  it("moves them to one day, and leaves out those already there", () => {
    const moves = bulkMoves({
      items: steps,
      line: null,
      day: { kind: "on", day: "2033-03-11" },
      schedule: plan,
      machines,
    });
    expect(moves.map((m) => [m.operationId, m.plannedOn, m.machineCode])).toEqual([
      [2, "2033-03-11", undefined],
      [1, "2033-03-11", undefined],
    ]);
  });

  it("counts working days over closed ones", () => {
    // Friday the 11th, then a closed weekend and Monday: past the schedule, Mon to Fri count.
    expect(workingDaysLater(plan, "ROT", "2033-03-10", 1)).toBe("2033-03-11");
    expect(workingDaysLater(plan, "ROT", "2033-03-10", 2)).toBe("2033-03-14");
  });
});

describe("readiness and speeds", () => {
  const nothing = { tooling: [], ink: [] };
  const item = (patch: Partial<Record<keyof ScheduledOperation, unknown>> = {}) =>
    fromScheduled(planned(1, "GL1", "2033-03-10", patch));

  it("is ready when not held, its board is in and nothing is awaited", () => {
    expect(readyToRun(item(), undefined)).toBe(true);
    expect(readyToRun(item({ board: { inStock: true } }), nothing)).toBe(true);
    expect(readyToRun(item({ board: { inStock: false } }), nothing)).toBe(false);
    expect(readyToRun(item({ hold: { reason: "ZZ" } }), nothing)).toBe(false);
    // The gluer waits for the press: only the job's current step can start.
    expect(readyToRun(item({ step: { state: "later" } }), nothing)).toBe(false);
    expect(readyToRun(item({ step: { state: "current" } }), nothing)).toBe(true);
    const die = { ...nothing, tooling: [{ kind: "die", state: "on_order" }] };
    expect(readyToRun(item(), die as unknown as JobBoardStatus)).toBe(false);
  });

  it("counts steps left to run with no speed, by machine", () => {
    const work = noSpeedWork([
      item({ runSpeed: 0 }),
      item({ runSpeed: 0, machineCode: "ROT" }),
      item({ runSpeed: 0, machineCode: "ROT" }),
      item({ runSpeed: 0, remainingQty: 0 }),
      item({ runSpeed: 1200 }),
    ]);
    expect(work).toEqual([
      { machineCode: "ROT", steps: 2 },
      { machineCode: "GL1", steps: 1 },
    ]);
  });
});

describe("finished steps", () => {
  const ops = [
    planned(1, "GL1", "2033-03-08", { estimatedHours: 2 }),
    planned(2, "GL1", "2033-03-08", {
      estimatedHours: 0,
      wholeHours: 3,
      completedAt: new Date("2033-03-08T18:00:00Z"),
    }),
  ];

  it("stay on their day, apart from what is left, and in its hours", () => {
    const cell = cellOf(board(ops, { today: "2033-03-09" }), "GL1", "2033-03-08");
    expect(ids(cell.items)).toEqual([1]);
    expect(ids(cell.done)).toEqual([2]);
    expect(cell.plannedHours).toBe(5);
  });

  it("are in their lane apart, and are never moved with the rest", () => {
    const lane = byRow(lanes(ops).lanes, "GL1");
    expect(ids(lane.items)).toEqual([1]);
    expect(ids(lane.done)).toEqual([2]);
    expect(lane.days.get("2033-03-08")?.plannedHours).toBe(5);
    expect(ids(stepsOnLine(schedule(ops), "GL1", "2033-03-08", "2033-03-08", machines))).toEqual([
      1,
    ]);
  });

  it("leave the lanes once their day has passed, and still count in the week's figures", () => {
    const lane = byRow(lanes(ops, { today: "2033-03-09" }).lanes, "GL1");
    expect(lane.done).toEqual([]);
    expect(lane.days.get("2033-03-08")?.plannedHours).toBe(2);
  });

  it("set what was planned beside what was booked, a Saturday worked included", () => {
    const hours = (machineCode: string, day: string, plannedHours: number, bookedHours: number) =>
      new PlanHoursDay({
        machineCode,
        day: day as IsoDate,
        steps: plannedHours > 0 ? 1 : 0,
        doneSteps: 0,
        plannedHours,
        bookedHours,
        downHours: 0,
      });
    const table = hoursByLine(board(ops, { today: "2033-03-09" }), [
      hours("GL1", "2033-03-08", 5, 4),
      hours("GL1", "2033-03-12", 0, 2),
      hours("LAM", "2033-03-08", 0, 1),
    ]);
    expect(table.days).toContain("2033-03-12");
    expect(byRow(table.lines, "GL1").total).toMatchObject({
      planned: 5,
      booked: 6,
      capacity: 38,
    });
    // A machine with nothing planned is there for what was booked on it.
    expect(table.lines.at(-1)).toMatchObject({ code: "LAM", total: { booked: 1 } });
    expect(table.total.booked).toBe(7);
  });
});

describe("goods in after the day a job runs", () => {
  const board = (lastDueOn: string | null, inStock = false) => ({ lastDueOn, inStock });
  const flags = (patch: Parameters<typeof planned>[3]) =>
    flagsOf(fromScheduled(planned(1, "GL1", "2033-03-09", patch)), "2033-03-08");

  it("flags board due later, not the same day, and not once it is in", () => {
    expect(flags({ board: board("2033-03-10") })).toEqual(["board-late"]);
    expect(flags({ board: board("2033-03-09") })).toEqual([]);
    expect(flags({ board: board(null) })).toEqual([]);
    expect(flags({ board: board("2033-03-10", true) })).toEqual([]);
  });

  it("flags outside work back later, as itself", () => {
    const after = { previousPlannedOn: "2033-03-10" };
    expect(flags({ ...after, previousMachineCode: "outwork" })).toEqual(["outwork-late"]);
    expect(flags({ ...after, previousMachineCode: "ROT" })).toEqual(["before-previous"]);
  });
});

describe("a list other people add to", () => {
  const at = (operationId: number, plannedOn: string, machineCode = "GL1") => ({
    operationId,
    plannedOn,
    machineCode,
  });
  const week = { from: "2033-03-07", to: "2033-03-13" };
  const seen = addSeen(nothingSeen, week, [at(1, "2033-03-08")]);

  it("ticks what was there, and never what came in or was moved since", () => {
    const none = new Map<string, boolean>();
    expect(isTicked(seen, none, at(1, "2033-03-08"), true)).toBe(true);
    expect(isTicked(seen, none, at(2, "2033-03-08"), true)).toBe(false);
    expect(isTicked(seen, none, at(1, "2033-03-09"), true)).toBe(false);
    expect([at(2, "2033-03-08"), at(1, "2033-03-08", "JSP")].map((s) => seenAs(seen, s))).toEqual([
      "new",
      "moved",
    ]);
  });

  it("keeps one that came in new when more days are asked for", () => {
    const more = addSeen(seen, { from: "2033-03-07", to: "2033-03-20" }, [
      at(1, "2033-03-08"),
      at(2, "2033-03-08"),
      at(3, "2033-03-15"),
    ]);
    expect(seenAs(more, at(2, "2033-03-08"))).toBe("new");
    expect(seenAs(more, at(3, "2033-03-15"))).toBe("seen");
  });
});

describe("the plan and the drawer, loaded apart", () => {
  type List = AsyncResult.AsyncResult<string, string>;
  const list = (value: string, waiting = false): List => AsyncResult.success(value, { waiting });

  it("wait for each other, so a step on its way is never in neither", () => {
    const shown = [list("plan 1", true), list("drawer 1", true)] as const;
    expect(together(shown, [list("plan 1", true), list("drawer 2")])).toBe(shown);
    expect(together(shown, [list("plan 2"), list("drawer 1", true)])).toBe(shown);
    const both = [list("plan 2"), list("drawer 2")] as const;
    expect(together(shown, both)).toBe(both);
  });

  it("are shown as they are when only one had anything new, or one failed", () => {
    const shown = [list("plan 1"), list("drawer 1")] as const;
    const one = [list("plan 2"), list("drawer 1")] as const;
    expect(together(shown, one)).toBe(one);
    const refused: List = AsyncResult.fail("no");
    const failed = [list("plan 1", true), refused] as const;
    expect(together(shown, failed)).toBe(failed);
  });
});

describe("a card just dropped", () => {
  const drawer = fromUnplanned(unplanned(1, "GL1"));
  const onGl1 = (day: string, sequenceOnDay: number | null = 1) =>
    planned(1, "GL1", day, { sequenceOnDay });
  const move = (item: PlanItem, plannedOn: string | null) => ({
    operationId: 1,
    machineCode: "GL1",
    plannedOn,
    position: undefined,
    item,
  });
  const isIn = (
    m: ReturnType<typeof move>,
    operations: ReadonlyArray<ScheduledOperation>,
    waiting: ReadonlyArray<UnplannedOperation> = [],
  ) => moveIsIn(m, { schedule: schedule(operations), unplanned: waiting });

  it("stays where it was dropped until the plan shows it", () => {
    const card = move(drawer, "2033-03-09");
    // Asked for before the save; then the drawer without it before the plan with it, or after.
    expect(isIn(card, [], [unplanned(1, "GL1")])).toBe(false);
    expect(isIn(card, [])).toBe(false);
    expect(isIn(card, [onGl1("2033-03-09")], [unplanned(1, "GL1")])).toBe(false);
    expect(isIn(card, [onGl1("2033-03-09")])).toBe(true);
    // In neither list, it is still on the board.
    const b = board([], { pending: dropped(card) });
    expect(ids(cellOf(b, "GL1", "2033-03-09").items)).toEqual([1]);
  });

  it("gives way to a new place in the day, the drawer, and somebody else's move", () => {
    const item = fromScheduled(onGl1("2033-03-08"));
    expect(isIn(move(item, "2033-03-08"), [onGl1("2033-03-08", 1)])).toBe(false);
    expect(isIn(move(item, "2033-03-08"), [onGl1("2033-03-08", 3)])).toBe(true);
    expect(isIn(move(item, null), [onGl1("2033-03-08")])).toBe(false);
    expect(isIn(move(item, null), [], [unplanned(1, "GL1")])).toBe(true);
    expect(isIn(move(item, "2033-03-09"), [onGl1("2033-03-10")])).toBe(true);
  });
});
