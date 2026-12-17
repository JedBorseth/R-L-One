import type { CrewAssignment, Machine, ReferenceCode, ScheduledOperation } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  loadSheet,
  type MorningRow,
  rowOrder,
  runOrders,
  saveSheet,
  sheetFromPlan,
  swapMachines,
} from "../src/components/planning/morning";

const machine = (code: string, patch: Partial<Machine> = {}): Machine =>
  ({
    code,
    description: `${code} machine`,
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
    sequenceOnDay: null,
    completedAt: null,
    customerName: "ZZ Customer",
    ...patch,
  }) as unknown as ScheduledOperation;

const crew = (machineCode: string, operatorCode: string): CrewAssignment =>
  ({ machineCode, operatorCode, operatorName: `ZZ ${operatorCode}` }) as CrewAssignment;

const operator = (code: string, active = true): ReferenceCode =>
  ({ kind: "operator", code, description: `ZZ ${code}`, active }) as unknown as ReferenceCode;

const machines = [
  machine("ZZB", { planningSeq: 2 }),
  machine("ZZA", { planningSeq: 1 }),
  machine("ZZA2", { planningResourceCode: "ZZA" }),
];

describe("the morning sheet", () => {
  const orders = runOrders(
    [
      op(3, "ZZA", { sequenceOnDay: 2 }),
      op(1, "ZZA2", { sequenceOnDay: 1 }),
      op(9, "ZZA", { completedAt: new Date() }),
      op(5, "ZZC", { customerName: null }),
    ],
    machines,
  );

  it("puts each machine's crew on it with its run order, then everyone else", () => {
    const sheet = sheetFromPlan({
      machines,
      orders,
      crew: [crew("ZZB", "OP2"), crew("ZZA", "OP1")],
      operators: [operator("OP1"), operator("OP2"), operator("OP3"), operator("OP4", false)],
    });
    expect(sheet.rows.map((r) => [r.operator, r.machine])).toEqual([
      ["ZZ OP1", "ZZA"],
      ["ZZ OP2", "ZZB"],
      // Work and no crew: a line for someone to be put on.
      ["", "ZZC"],
      // On no crew: no machine yet. Inactive operators are left off.
      ["ZZ OP3", ""],
    ]);
    const [first, , third] = sheet.rows;
    expect(rowOrder(first!, machines, orders)).toBe("1. 1 · ZZ Customer\n2. 3 · ZZ Customer");
    expect(rowOrder(third!, machines, orders)).toBe("1. 5 · Stock job");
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
    const row = { id: "r", operator: "", machine: "ZZA", order: null };
    expect(rowOrder(row, machines, stepped)).toBe(
      "1. 1 · ZZ Customer (Step 2/3, after step 1, ZZB)\n2. 2 · ZZ Customer",
    );
  });

  it("follows a typed machine's run order until the order is typed over", () => {
    const row: MorningRow = { id: "a", operator: "ZZ OP", machine: "zza2", order: null };
    expect(rowOrder(row, machines, orders)).toBe("1. 1 · ZZ Customer\n2. 3 · ZZ Customer");
    expect(rowOrder({ ...row, machine: "Sweeping" }, machines, orders)).toBe("");
    expect(rowOrder({ ...row, order: "Clean up first" }, machines, orders)).toBe("Clean up first");
  });

  it("swaps machines and their orders between two lines", () => {
    const rows: ReadonlyArray<MorningRow> = [
      { id: "a", operator: "A", machine: "ZZA", order: null },
      { id: "b", operator: "B", machine: "ZZB", order: "Typed" },
    ];
    expect(swapMachines(rows, "a", "b")).toEqual([
      { id: "a", operator: "A", machine: "ZZB", order: "Typed" },
      { id: "b", operator: "B", machine: "ZZA", order: null },
    ]);
  });

  it("is kept per day and drops sheets for days long gone", () => {
    const data = new Map<string, string>();
    const storage = {
      get length() {
        return data.size;
      },
      key: (i: number) => [...data.keys()][i] ?? null,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
      clear: () => data.clear(),
    } as Storage;
    const sheet = { rows: [{ id: "a", operator: "A", machine: "", order: null }], notes: "n" };
    saveSheet(storage, "2033-01-01", sheet, "2033-01-01");
    saveSheet(storage, "2033-02-01", sheet, "2033-02-01");
    expect(loadSheet(storage, "2033-01-01")).toBeUndefined();
    expect(loadSheet(storage, "2033-02-01")).toEqual(sheet);
    data.set("rl-one:morning-sheet:2033-02-02", "{not json");
    expect(loadSheet(storage, "2033-02-02")).toBeUndefined();
  });
});
