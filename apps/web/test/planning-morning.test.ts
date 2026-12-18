import type {
  CrewAssignment,
  Machine,
  ReferenceCode,
  ScheduledOperation,
  UsualMachine,
} from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  type DailySheet,
  lineOrder,
  machineTone,
  runOrders,
  type SheetLine,
  type SheetPerson,
  sheetFromPlan,
  swapMachines,
  tempTotal,
  trackFromPlan,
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
    ...patch,
  }) as unknown as ScheduledOperation;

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
    expect(lineOrder(first, machines, orders)).toBe(
      "ZZP1 ZZ Customer PO: PO-77 (job 1)\nZZP3 ZZ Customer (job 3)",
    );
    expect(lineOrder(line("ZZC"), machines, orders)).toBe("ZZP5 Stock (job 5)");
  });

  it("starts from the last sheet kept: whoever was taken off stays off", () => {
    const previous: DailySheet = {
      people: [
        { id: "a", operator: "ZZ OP3", lines: [line("zza2"), line("Yard")] },
        { id: "b", operator: "zz op4", lines: [line("")] },
        { id: "c", operator: "", lines: [line("ZZB")] },
        { id: "d", operator: "ZZ Helper", lines: [line("ZZB")] },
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
      // The crew wins over the last sheet.
      ["zz op4", ["ZZD"]],
      ["", ["ZZC"]],
    ]);
    // OP1 was not on the last sheet nor the crew: left off.
    expect(sheet.temp).toEqual([expect.objectContaining({ machine: "Gluing", people: "2" })]);
    expect(sheet.temp[0]!.id).not.toBe("t");
    expect(sheet.track.map((t) => t.text)).toEqual(["ZZP1 ZZ Customer (due Mar 1)"]);
    expect(sheet.reminders).toEqual([]);
  });

  it("says which step of its job each one is, on a job of several", () => {
    const stepped = runOrders(
      [
        op(1, "ZZA", {
          sequenceOnDay: 1,
          step: { no: 2, of: 3, state: "later", waitsFor: { no: 1, machineCode: "ZZB" } },
        }),
        op(2, "ZZA", {
          sequenceOnDay: 2,
          step: { no: 1, of: 1, state: "current", waitsFor: null },
        }),
      ],
      machines,
    );
    expect(lineOrder(line("ZZA"), machines, stepped)).toBe(
      "ZZP1 ZZ Customer (job 1, Step 2/3, after step 1, ZZB)\nZZP2 ZZ Customer (job 2)",
    );
  });

  it("follows a typed machine's run order until the order is typed over", () => {
    expect(lineOrder(line("zza2"), machines, orders)).toMatch(/^ZZP1 .*\nZZP3 /);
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
      "ZZP2 ZZ Customer (due 03/01/33)",
      "ZZP3 Stock (due 03/02/33)",
      "ZZP1 ZZ Customer PO: 18939 (due 03/09/33)",
    ]);
  });

  it("adds up temp labour and colours machines by the work they do", () => {
    expect(
      tempTotal([
        { id: "1", machine: "", people: "4", note: "" },
        { id: "2", machine: "", people: " 2 ", note: "" },
        { id: "3", machine: "", people: "2-3", note: "" },
        { id: "4", machine: "", people: "", note: "" },
      ]),
    ).toBe(6);
    const kinds = [
      machine("ZZC1", { operationCode: "DIE" }),
      machine("ZZC2", { operationCode: "DIE" }),
    ];
    expect(machineTone("zzc1", kinds, 8)).toBe(machineTone("ZZC2", kinds, 8));
    expect(machineTone("", kinds, 8)).toBeUndefined();
  });
});
