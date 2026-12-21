import type {
  CrewAssignment,
  IsoDate,
  Machine,
  ReferenceCode,
  ScheduledOperation,
  UpcomingJob,
  UsualMachine,
} from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  addJob,
  type DailySheet,
  jobsNotOnSheet,
  lineOrder,
  machineTone,
  newTemp,
  nextTempName,
  removeJob,
  runOrders,
  type SheetJob,
  type SheetLine,
  type SheetPerson,
  sheetFromPlan,
  swapMachines,
  tempCount,
  trackFromPlan,
  withTempRows,
} from "../src/components/planning/morning";

const machine = (code: string, patch: Partial<Machine> = {}): Machine =>
  ({
    code,
    description: `${code} machine`,
    operationCode: null,
    planningResourceCode: null,
    planningSeq: 0,
    active: true,
    ...patch,
  }) as unknown as Machine;

const op = (
  woNo: number,
  machineCode: string,
  patch: Partial<Record<keyof ScheduledOperation, unknown>> = {},
): ScheduledOperation =>
  ({
    operationId: woNo,
    woNo,
    seq: 10,
    machineCode,
    plannedOn: "2033-03-02",
    sequenceOnDay: null,
    completedAt: null,
    jobDueOn: "2033-03-10",
    late: false,
    customerName: "ZZ Customer",
    customerPo: "",
    partNo: `ZZP${woNo}`,
    plannedQty: 1000,
    route: "ZZB ZZA",
    ...patch,
  }) as unknown as ScheduledOperation;

const upcoming = (woNo: number, dueOn = "2033-03-04"): UpcomingJob =>
  ({
    woNo,
    partNo: `ZZU${woNo}`,
    dueOn,
    route: "ZZA ZZD",
    quantity: 2500,
    nextMachineCode: "ZZA",
    plannedOn: null,
  }) as unknown as UpcomingJob;

const job = (woNo: number, id = `j${woNo}`): SheetJob => ({
  id,
  woNo,
  partNo: `ZZU${woNo}`,
  dueOn: "2033-03-04" as IsoDate,
  route: "ZZA ZZD",
  quantity: 2500,
});

const crew = (machineCode: string, operatorCode: string): CrewAssignment =>
  ({ machineCode, operatorCode, operatorName: `ZZ ${operatorCode}` }) as CrewAssignment;

const operator = (code: string, active = true): ReferenceCode =>
  ({ kind: "operator", code, description: `ZZ ${code}`, active }) as unknown as ReferenceCode;

const usual = (operatorCode: string, machineCode: string): UsualMachine =>
  ({ operatorCode, machineCode, source: "bookings" }) as UsualMachine;

const machines = [
  machine("ZZB", { planningSeq: 2 }),
  machine("ZZA", { planningSeq: 1 }),
  machine("ZZA2", { planningResourceCode: "ZZA" }),
  machine("ZZD", { planningSeq: 3 }),
];

const line = (machine: string, patch: Partial<SheetLine> = {}): SheetLine => ({
  id: `l-${machine}`,
  machine,
  order: null,
  note: "",
  ...patch,
});

/** Each employee and their machines, as the sheet lists them. */
const who = (sheet: DailySheet) =>
  sheet.people.map((p) => [p.operator, p.lines.map((l) => l.machine)]);

describe("the daily tasks sheet", () => {
  const orders = runOrders(
    [
      op(3, "ZZA", { sequenceOnDay: 2 }),
      op(1, "ZZA2", { sequenceOnDay: 1, customerPo: "PO-77" }),
      op(9, "ZZA", { completedAt: new Date() }),
      op(5, "ZZC", { customerName: null }),
    ],
    machines,
  );
  const plan = {
    machines,
    orders,
    operators: [
      operator("OP1"),
      operator("OP2"),
      operator("OP3"),
      operator("OP4"),
      operator("OP5", false),
    ],
    track: [],
  };

  it("puts everyone on their crew this week, else their usual machine", () => {
    const sheet = sheetFromPlan({
      ...plan,
      crew: [crew("ZZB", "OP2"), crew("ZZA", "OP1"), crew("ZZA2", "OP1")],
      usual: [usual("OP3", "ZZD"), usual("OP2", "ZZD")],
      previous: null,
    });
    expect(who(sheet)).toEqual([
      // On the crew: the planning line, once.
      ["ZZ OP1", ["ZZA"]],
      ["ZZ OP2", ["ZZB"]],
      // Not crewed: their usual machine.
      ["ZZ OP3", ["ZZD"]],
      // Work and nobody on it: a line for someone to be put on.
      ["", ["ZZC"]],
      // Nothing to go on: no machine yet. Inactive operators are left off.
      ["ZZ OP4", [""]],
    ]);
    expect(sheet.temp).toEqual([]);
    expect(sheet.reminders).toEqual([]);
    const first = sheet.people[0]!.lines[0]!;
    // Each job as job number, item, due date, route and quantity: no long names.
    expect(lineOrder(first, machines, orders)).toBe(
      "Job 1 · ZZP1 · due 03/10/33 · ZZB ZZA · qty 1,000\n" +
        "Job 3 · ZZP3 · due 03/10/33 · ZZB ZZA · qty 1,000",
    );
    expect(lineOrder(line("ZZC"), machines, orders)).toBe(
      "Job 5 · ZZP5 · due 03/10/33 · ZZB ZZA · qty 1,000",
    );
  });

  it("starts from the last sheet kept: whoever was taken off stays off", () => {
    const previous: DailySheet = {
      people: [
        { id: "a", operator: "ZZ OP3", lines: [line("zza2"), line("Yard")] },
        { id: "b", operator: "zz op4", lines: [line("")] },
        { id: "c", operator: "", lines: [line("ZZB")] },
        { id: "d", operator: "ZZ Helper", lines: [line("ZZB")] },
        { id: "e", operator: "Temp 1", temp: true, lines: [line("ZZD")] },
      ],
      temp: [{ id: "t", machine: "Gluing", people: "2", note: "ZZ rush" }],
      track: [{ id: "k", text: "Old news" }],
      reminders: [{ id: "r", text: "Done yesterday" }],
    };
    const sheet = sheetFromPlan({
      ...plan,
      crew: [crew("ZZD", "OP4"), crew("ZZB", "OP2")],
      usual: [usual("OP3", "ZZD")],
      track: ["ZZP1 ZZ Customer (due Mar 1)"],
      previous,
    });
    expect(who(sheet)).toEqual([
      // Last sheet's machines, as the board knows them, before their usual machine.
      ["ZZ OP3", ["ZZA", "Yard"]],
      ["ZZ Helper", ["ZZB"]],
      // Crewed this week, though not on the last sheet.
      ["ZZ OP2", ["ZZB"]],
      // Temps stay on, on their machines: the one already a row, and those counted by machine
      // on a sheet kept before temps had rows of their own.
      ["Temp 1", ["ZZD"]],
      // The crew wins over the last sheet.
      ["zz op4", ["ZZD"]],
      ["Temp 2", ["Gluing"]],
      ["Temp 3", ["Gluing"]],
      ["", ["ZZC"]],
    ]);
    // OP1 was not on the last sheet nor the crew: left off.
    expect(sheet.people.filter((p) => p.temp).map((p) => p.operator)).toEqual([
      "Temp 1",
      "Temp 2",
      "Temp 3",
    ]);
    expect(sheet.temp).toEqual([]);
    expect(sheet.track.map((t) => t.text)).toEqual(["ZZP1 ZZ Customer (due Mar 1)"]);
    // Jobs put on a line by hand stay with their day.
    expect(sheet.people.flatMap((p) => p.lines).some((l) => l.jobs !== undefined)).toBe(false);
    expect(sheet.reminders).toEqual([]);
  });

  it("lists a line's run order, then the jobs put on it by hand", () => {
    expect(lineOrder(line("ZZA", { jobs: [job(42)] }), machines, orders)).toBe(
      "Job 1 · ZZP1 · due 03/10/33 · ZZB ZZA · qty 1,000\n" +
        "Job 3 · ZZP3 · due 03/10/33 · ZZB ZZA · qty 1,000\n" +
        "Job 42 · ZZU42 · due 03/04/33 · ZZA ZZD · qty 2,500",
    );
    // A job with no route leaves it out.
    expect(lineOrder(line("Yard", { jobs: [{ ...job(7), route: "" }] }), machines, orders)).toBe(
      "Job 7 · ZZU7 · due 03/04/33 · qty 2,500",
    );
  });

  it("follows a typed machine's run order until the order is typed over", () => {
    expect(lineOrder(line("zza2"), machines, orders)).toMatch(/^Job 1 .*\nJob 3 /);
    expect(lineOrder(line("Sweeping"), machines, orders)).toBe("");
    expect(lineOrder(line("ZZA", { order: "Clean up first" }), machines, orders)).toBe(
      "Clean up first",
    );
  });

  it("swaps machines and their orders between two lines, across employees", () => {
    const people: ReadonlyArray<SheetPerson> = [
      { id: "p", operator: "A", lines: [line("ZZA", { id: "a" }), line("ZZD", { id: "x" })] },
      { id: "q", operator: "B", lines: [line("ZZB", { id: "b", order: "Typed", note: "n" })] },
    ];
    expect(swapMachines(people, "a", "b")).toEqual([
      {
        id: "p",
        operator: "A",
        lines: [line("ZZB", { id: "a", order: "Typed" }), line("ZZD", { id: "x" })],
      },
      { id: "q", operator: "B", lines: [line("ZZA", { id: "b", note: "n" })] },
    ]);
    // Jobs put on a line go with its machine.
    const withJob: ReadonlyArray<SheetPerson> = [
      { id: "p", operator: "A", lines: [line("ZZA", { id: "a", jobs: [job(42)] })] },
      { id: "q", operator: "B", lines: [line("ZZB", { id: "b" })] },
    ];
    expect(swapMachines(withJob, "a", "b").map((p) => p.lines[0])).toEqual([
      line("ZZB", { id: "a" }),
      line("ZZA", { id: "b", jobs: [job(42)] }),
    ]);
  });

  it("keeps on track the jobs behind, planned late or due by the day", () => {
    const track = trackFromPlan("2033-03-02", [
      op(1, "ZZA", { plannedOn: "2033-02-28", jobDueOn: "2033-03-09", customerPo: "18939" }),
      op(2, "ZZA", { late: true, jobDueOn: "2033-03-01" }),
      op(3, "ZZA", { jobDueOn: "2033-03-02", customerName: null }),
      // Fine: planned on the day, due later.
      op(4, "ZZA"),
      // Done.
      op(5, "ZZA", { late: true, completedAt: new Date() }),
      // Another step of a job already listed.
      op(1, "ZZB", { plannedOn: "2033-03-01", jobDueOn: "2033-03-09" }),
    ]);
    expect(track).toEqual([
      "Job 2 · ZZP2 · due 03/01/33 · ZZB ZZA · qty 1,000",
      "Job 3 · ZZP3 · due 03/02/33 · ZZB ZZA · qty 1,000",
      "Job 1 · ZZP1 · due 03/09/33 · ZZB ZZA · qty 1,000",
    ]);
  });

  it("adds temps as rows of their own, Temp 1, Temp 2, …", () => {
    const people: ReadonlyArray<SheetPerson> = [
      { id: "a", operator: "ZZ Ann", lines: [line("ZZA")] },
      { id: "b", operator: "Temp 2", temp: true, lines: [line("ZZB")] },
    ];
    expect(nextTempName([])).toBe("Temp 1");
    expect(nextTempName(people)).toBe("Temp 3");
    const temp = newTemp(people);
    expect(temp).toMatchObject({ operator: "Temp 3", temp: true, lines: [{ machine: "" }] });
    // Renamed once their name is known, still a temp.
    expect(tempCount([...people, { ...temp, operator: "ZZ Sam" }])).toBe(2);

    // A sheet kept when temps were counted by machine.
    const kept = withTempRows({
      people,
      temp: [
        { id: "1", machine: "ZZD", people: "2", note: "ZZ rush" },
        { id: "2", machine: "", people: "2-3", note: "" },
        { id: "3", machine: "ZZA", people: "", note: "" },
      ],
      track: [],
      reminders: [],
    });
    expect(kept.temp).toEqual([]);
    expect(
      kept.people.slice(2).map((p) => [p.operator, p.temp, p.lines[0]!.machine, p.lines[0]!.note]),
    ).toEqual([
      ["Temp 3", true, "ZZD", "ZZ rush"],
      ["Temp 4", true, "ZZD", "ZZ rush"],
      ["Temp 5", true, "", "2-3 temps"],
      ["Temp 6", true, "ZZA", ""],
    ]);
  });

  it("puts jobs due soon on a line, once, and lists those not on the day yet", () => {
    const people: ReadonlyArray<SheetPerson> = [
      { id: "p", operator: "A", lines: [line("ZZA", { id: "a" }), line("ZZD", { id: "d" })] },
    ];
    const once = addJob(addJob(people, "a", job(42, "x")), "a", job(42, "y"));
    expect(once[0]!.lines[0]!.jobs).toEqual([job(42, "x")]);
    expect(once[0]!.lines[1]!.jobs).toBeUndefined();
    expect(removeJob(once, "a", "x")[0]!.lines[0]!.jobs).toEqual([]);

    // Not in the day's run order (job 3) nor put on a line (job 42).
    const due = [upcoming(3), upcoming(42), upcoming(50, "2033-02-01"), upcoming(51)];
    expect(jobsNotOnSheet(due, orders, once).map((j) => j.woNo)).toEqual([50, 51]);
  });

  it("colours machines by the work they do", () => {
    const kinds = [
      machine("ZZC1", { operationCode: "DIE" }),
      machine("ZZC2", { operationCode: "DIE" }),
    ];
    expect(machineTone("zzc1", kinds, 8)).toBe(machineTone("ZZC2", kinds, 8));
    expect(machineTone("", kinds, 8)).toBeUndefined();
  });
});
