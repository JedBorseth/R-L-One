import type { CrewAssignment, Machine, ReferenceCode, ScheduledOperation } from "@rl-one/domain";
import { stepLine } from "@/components/production/job-step-text";
import { resourceOf } from "./model";

/**
 * The morning sheet: where every operator will be at the start of a day, worked out from
 * the week's crew and the day's plan, then changed freely on the sheet. Nothing on it is
 * saved to the plan or the crew; the sheet keeps itself in the browser, one per day.
 */

/** One line of the sheet: an operator, the machine they run, and its jobs in run order. */
export interface MorningRow {
  readonly id: string;
  readonly operator: string;
  readonly machine: string;
  /**
   * The order typed in by hand; null follows the machine, so the line shows the plan's run
   * order of whatever machine is in `machine`.
   */
  readonly order: string | null;
}

export interface MorningSheet {
  readonly rows: ReadonlyArray<MorningRow>;
  readonly notes: string;
}

/** A machine's run order on the day, one line per job not yet done. */
export type RunOrders = ReadonlyMap<string, ReadonlyArray<ScheduledOperation>>;

let nextId = 0;
export const rowId = () => `r${Date.now().toString(36)}${(nextId++).toString(36)}`;

/** The day's operations still to do, by planning resource, in the board's run order. */
export const runOrders = (
  operations: ReadonlyArray<ScheduledOperation>,
  machines: ReadonlyArray<Machine>,
): RunOrders => {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const lists = new Map<string, Array<ScheduledOperation>>();
  for (const op of operations) {
    if (op.completedAt !== null) continue;
    const code = resourceOf(op.machineCode, byCode);
    const list = lists.get(code) ?? [];
    list.push(op);
    lists.set(code, list);
  }
  for (const list of lists.values()) {
    list.sort(
      (a, b) =>
        (a.sequenceOnDay ?? Number.MAX_SAFE_INTEGER) -
          (b.sequenceOnDay ?? Number.MAX_SAFE_INTEGER) ||
        a.woNo - b.woNo ||
        a.seq - b.seq,
    );
  }
  return lists;
};

/** The planning resource a typed machine names, or undefined when it names none. */
export const machineOf = (text: string, machines: ReadonlyArray<Machine>): Machine | undefined => {
  const wanted = text.trim().toUpperCase();
  if (wanted === "") return undefined;
  const byCode = new Map(machines.map((m) => [m.code.toUpperCase(), m]));
  const machine = byCode.get(wanted);
  if (machine === undefined) return undefined;
  return byCode.get(resourceOf(machine.code, byCode).toUpperCase()) ?? machine;
};

/**
 * A run order as the sheet prints it: "1. 10234 · Customer", a line each, with the step on a job
 * of several ("2. 10235 · Customer (Step 2/3, after step 1, JLP)").
 */
export const orderText = (operations: ReadonlyArray<ScheduledOperation>): string =>
  operations
    .map((op, i) => {
      const step = stepLine(op.step);
      return `${i + 1}. ${op.woNo} · ${op.customerName ?? "Stock job"}${step ? ` (${step})` : ""}`;
    })
    .join("\n");

/** What a row's order says: typed by hand, else the run order of its machine. */
export const rowOrder = (
  row: MorningRow,
  machines: ReadonlyArray<Machine>,
  orders: RunOrders,
): string => {
  if (row.order !== null) return row.order;
  // A machine no longer active can still have work planned on it.
  const code = machineOf(row.machine, machines)?.code ?? row.machine.trim().toUpperCase();
  return orderText(orders.get(code) ?? []);
};

const operatorLabel = (op: ReferenceCode) => op.description.trim() || op.code;

/**
 * The sheet as the plan has it: each machine with work or crew in board order, a line per
 * operator on its crew (a line with no operator when it has work and no crew), then every
 * operator on no crew this week, with no machine yet.
 */
export const sheetFromPlan = ({
  machines,
  orders,
  crew,
  operators,
}: {
  readonly machines: ReadonlyArray<Machine>;
  readonly orders: RunOrders;
  readonly crew: ReadonlyArray<CrewAssignment>;
  readonly operators: ReadonlyArray<ReferenceCode>;
}): MorningSheet => {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const crewByMachine = new Map<string, Array<CrewAssignment>>();
  for (const c of crew) {
    const code = resourceOf(c.machineCode, byCode);
    const list = crewByMachine.get(code) ?? [];
    list.push(c);
    crewByMachine.set(code, list);
  }
  const order = (code: string) => byCode.get(code)?.planningSeq ?? Number.MAX_SAFE_INTEGER;
  const codes = [...new Set([...crewByMachine.keys(), ...orders.keys()])].sort(
    (a, b) => order(a) - order(b) || a.localeCompare(b),
  );
  const rows: Array<MorningRow> = [];
  const placed = new Set<string>();
  for (const code of codes) {
    const onIt = crewByMachine.get(code) ?? [];
    if (onIt.length === 0) {
      rows.push({ id: rowId(), operator: "", machine: code, order: null });
      continue;
    }
    for (const c of onIt) {
      placed.add(c.operatorCode);
      rows.push({
        id: rowId(),
        operator: c.operatorName.trim() || c.operatorCode,
        machine: code,
        order: null,
      });
    }
  }
  for (const op of operators) {
    if (!op.active || placed.has(op.code)) continue;
    rows.push({ id: rowId(), operator: operatorLabel(op), machine: "", order: null });
  }
  return { rows, notes: "" };
};

/** Swaps two rows' machines, and the order that goes with each. */
export const swapMachines = (
  rows: ReadonlyArray<MorningRow>,
  fromId: string,
  toId: string,
): ReadonlyArray<MorningRow> => {
  const from = rows.find((r) => r.id === fromId);
  const to = rows.find((r) => r.id === toId);
  if (from === undefined || to === undefined || from === to) return rows;
  return rows.map((r) =>
    r.id === fromId
      ? { ...r, machine: to.machine, order: to.order }
      : r.id === toId
        ? { ...r, machine: from.machine, order: from.order }
        : r,
  );
};

// ---------------------------------------------------------------------------------------
// Kept in the browser, one sheet per day

const storagePrefix = "rl-one:morning-sheet:";
/** Sheets older than this many days are dropped when another is saved. */
const keepDays = 14;

const isRow = (value: unknown): value is MorningRow => {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Record<string, unknown>;
  return (
    typeof r.id === "string" &&
    typeof r.operator === "string" &&
    typeof r.machine === "string" &&
    (r.order === null || typeof r.order === "string")
  );
};

/** The sheet kept for `day`, if there is one and it reads. */
export const loadSheet = (storage: Storage, day: string): MorningSheet | undefined => {
  try {
    const raw = storage.getItem(storagePrefix + day);
    if (raw === null) return undefined;
    const value = JSON.parse(raw) as unknown;
    if (typeof value !== "object" || value === null) return undefined;
    const { rows, notes } = value as Record<string, unknown>;
    if (!Array.isArray(rows) || !rows.every(isRow) || typeof notes !== "string") return undefined;
    return { rows, notes };
  } catch {
    return undefined;
  }
};

/** Keeps `sheet` for `day`, and drops sheets for days long gone. */
export const saveSheet = (storage: Storage, day: string, sheet: MorningSheet, today: string) => {
  try {
    storage.setItem(storagePrefix + day, JSON.stringify(sheet));
    const cutoff = new Date(`${today}T00:00:00Z`).getTime() - keepDays * 86_400_000;
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key === null || !key.startsWith(storagePrefix)) continue;
      const kept = new Date(`${key.slice(storagePrefix.length)}T00:00:00Z`).getTime();
      if (!(kept >= cutoff)) storage.removeItem(key);
    }
  } catch {
    // Storage full or blocked: the sheet still works, it just isn't kept.
  }
};

export const forgetSheet = (storage: Storage, day: string) => {
  try {
    storage.removeItem(storagePrefix + day);
  } catch {
    // Nothing kept to forget.
  }
};
