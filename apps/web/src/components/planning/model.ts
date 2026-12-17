import {
  type JobBoard,
  type JobSample,
  type JobStep,
  keptAlternates,
  type Machine,
  type MachineSchedule,
  type ScheduledOperation,
  type SheetMisfit,
  type SheetSize,
  sheetMisfits,
  type UnplannedOperation,
} from "@rl-one/domain";
import { addDays, daysBetween, inches } from "@/lib/format";

/**
 * The planning board as plain data: one row per planning resource (a physical machine and
 * the costing codes it carries: JSP carries JMP and JLP), one column per day of the week,
 * the operations in each cell in run order, and the drawer of operations nobody has planned.
 * Pure functions, so the page, the drag and drop and the tests share one shape.
 */

/** An operation on the board or in the drawer. */
export interface PlanItem {
  readonly operationId: number;
  readonly woNo: number;
  readonly seq: number;
  readonly machineCode: string;
  readonly operationCode: string | null;
  /** Null in the drawer. */
  readonly plannedOn: string | null;
  readonly sequenceOnDay: number | null;
  readonly dateLocked: boolean;
  readonly plannedQty: number;
  readonly bookedQty: number;
  readonly remainingQty: number;
  readonly estimatedHours: number;
  readonly jobStatus: string;
  readonly jobDueOn: string;
  readonly orderNo: number | null;
  readonly lineNo: number | null;
  readonly customerPo: string;
  readonly customerCode: string | null;
  readonly customerName: string | null;
  readonly partNo: string;
  readonly description: string;
  readonly previousMachineCode: string | null;
  readonly previousPlannedOn: string | null;
  /** Its place in the job's route and whether it is the one to run. */
  readonly step?: JobStep | undefined;
  /** The sample the job makes; null or absent for every other job. */
  readonly sample?: JobSample | null | undefined;
  /** The job's board sheet; null when the spec does not say. */
  readonly sheet: SheetSize | null;
  /** How the sheet is outside its machine's limits; empty when it fits. */
  readonly misfits: ReadonlyArray<SheetMisfit>;
  /** Other machines for the same work that the sheet fits (when it does not fit its own). */
  readonly fitsOn: ReadonlyArray<string>;
  /** The job's board and where it is (planned operations); null in the drawer or with none. */
  readonly board?: JobBoard | null;
  /** The customer's reference for the part; empty when unknown. */
  readonly customerRef?: string;
  /** The job's machines in route order, e.g. "JLP GL1"; empty when unknown. */
  readonly route?: string;
}

const sheetOf = (op: {
  readonly sheetWidth16ths: number | null;
  readonly sheetLength16ths: number | null;
}): SheetSize | null =>
  op.sheetWidth16ths === null || op.sheetLength16ths === null
    ? null
    : { width16ths: op.sheetWidth16ths, length16ths: op.sheetLength16ths };

/**
 * Machines that can take an operation off `machineCode` and that the sheet fits: active,
 * on the same planning resource or running the same operation code.
 */
export function fittingAlternatives(
  machineCode: string,
  operationCode: string | null,
  sheet: SheetSize | null,
  machines: ReadonlyArray<Machine>,
): ReadonlyArray<string> {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const resource = resourceOf(machineCode, byCode);
  const fits = (m: Machine | undefined): m is Machine =>
    m?.active === true && m.code !== machineCode && sheetMisfits(m, sheet).length === 0;
  // Its kept alternates first (WIPm002a), in their order, then the ones worked out.
  const current = byCode.get(machineCode);
  const kept = current
    ? keptAlternates(current, sheet?.width16ths ?? null)
        .map((code) => byCode.get(code))
        .filter(fits)
        .map((m) => m.code)
    : [];
  const worked = machines
    .filter(
      (m) =>
        fits(m) &&
        !kept.includes(m.code) &&
        (resourceOf(m.code, byCode) === resource ||
          (operationCode !== null && m.operationCode === operationCode)),
    )
    .map((m) => m.code)
    .sort();
  return [...kept, ...worked];
}

/** An item's fit on its (possibly new) machine. */
export function withFit(item: PlanItem, machines: ReadonlyArray<Machine>): PlanItem {
  const machine = machines.find((m) => m.code === item.machineCode);
  const misfits = machine ? sheetMisfits(machine, item.sheet) : [];
  return {
    ...item,
    misfits,
    fitsOn:
      misfits.length === 0
        ? []
        : fittingAlternatives(item.machineCode, item.operationCode, item.sheet, machines),
  };
}

export const fromScheduled = (op: ScheduledOperation): PlanItem => ({
  operationId: op.operationId,
  woNo: op.woNo,
  seq: op.seq,
  machineCode: op.machineCode,
  operationCode: op.operationCode,
  plannedOn: op.plannedOn,
  sequenceOnDay: op.sequenceOnDay,
  dateLocked: op.dateLocked,
  plannedQty: op.plannedQty,
  bookedQty: op.bookedQty,
  remainingQty: op.remainingQty,
  estimatedHours: op.estimatedHours,
  jobStatus: op.jobStatus,
  jobDueOn: op.jobDueOn,
  orderNo: op.orderNo,
  lineNo: op.lineNo,
  customerPo: op.customerPo,
  customerCode: op.customerCode,
  customerName: op.customerName,
  partNo: op.partNo,
  description: op.description,
  previousMachineCode: op.previousMachineCode,
  previousPlannedOn: op.previousPlannedOn,
  sample: op.sample,
  step: op.step,
  sheet: sheetOf(op),
  misfits: [],
  fitsOn: [],
  board: op.board ?? null,
  customerRef: op.customerRef ?? "",
  route: op.route ?? "",
});

export const fromUnplanned = (op: UnplannedOperation): PlanItem => ({
  operationId: op.operationId,
  woNo: op.woNo,
  seq: op.seq,
  machineCode: op.machineCode,
  operationCode: op.operationCode,
  plannedOn: null,
  sequenceOnDay: null,
  dateLocked: false,
  plannedQty: op.plannedQty,
  bookedQty: op.bookedQty,
  remainingQty: op.remainingQty,
  estimatedHours: op.estimatedHours,
  jobStatus: op.jobStatus,
  jobDueOn: op.jobDueOn,
  orderNo: op.orderNo,
  lineNo: op.lineNo,
  customerPo: op.customerPo,
  customerCode: op.customerCode,
  customerName: op.customerName,
  partNo: op.partNo,
  description: op.description,
  previousMachineCode: op.previousMachineCode,
  previousPlannedOn: op.previousPlannedOn,
  sample: op.sample,
  step: op.step,
  sheet: sheetOf(op),
  misfits: [],
  fitsOn: [],
});

/** A move the server has not confirmed yet, shown on the board straight away. */
export interface PendingMove {
  readonly operationId: number;
  /** The machine after the move (the same as before when it stays). */
  readonly machineCode: string;
  /** Null: back to the drawer. */
  readonly plannedOn: string | null;
  /** Place in the cell's run order; undefined = last. */
  readonly position: number | undefined;
}

/* ------------------------------------------------------------------------------------------ */
/* Weeks                                                                                       */

/** The Monday on or before `iso`. */
export const mondayOf = (iso: string): string => {
  const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return addDays(iso, dow === 0 ? -6 : 1 - dow);
};

export const isMonday = (iso: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso) && new Date(`${iso}T00:00:00Z`).getUTCDay() === 1;

/** Monday to Sunday of the week that starts on `weekOf`, or of `weeks` weeks from it. */
export const weekDays = (weekOf: string, weeks = 1): ReadonlyArray<string> =>
  Array.from({ length: 7 * weeks }, (_, i) => addDays(weekOf, i));

const isWeekend = (iso: string) => {
  const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6;
};

/* ------------------------------------------------------------------------------------------ */
/* Rows                                                                                        */

export interface BoardCell {
  readonly day: string;
  readonly items: ReadonlyArray<PlanItem>;
  readonly plannedHours: number;
  /** The resource's working hours that day; 0 = closed. */
  readonly capacityHours: number;
  /** A catch-up day: plannable by hand, left out of suggestions. */
  readonly catchUp: boolean;
}

export interface BoardRow {
  /** The planning resource: the machine the row stands for. */
  readonly code: string;
  readonly description: string;
  /** Machines planned on this row: the resource first, then those it carries. */
  readonly machines: ReadonlyArray<Machine>;
  /** Operators the resource needs (its crew size). */
  readonly crewNeeded: number;
  /** Operations planned before the first day shown and still not done. */
  readonly behind: ReadonlyArray<PlanItem>;
  readonly cells: ReadonlyArray<BoardCell>;
  readonly plannedHours: number;
  /** Normal working hours this week (catch-up days left out). */
  readonly capacityHours: number;
  /** Operations of this resource waiting in the drawer. */
  readonly unplannedCount: number;
}

export interface Board {
  readonly weekOf: string;
  readonly days: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<BoardRow>;
  /** Whether the Behind column shows (the week holds today or is past). */
  readonly showBehind: boolean;
  /** The drawer: operations with no planned day, earliest due first. */
  readonly unplanned: ReadonlyArray<PlanItem>;
}

/** The planning resource a machine is planned on: its own code unless another carries it. */
export const resourceOf = (machineCode: string, byCode: ReadonlyMap<string, Machine>): string =>
  byCode.get(machineCode)?.planningResourceCode ?? machineCode;

const runOrder = (a: PlanItem, b: PlanItem) =>
  (a.sequenceOnDay ?? Number.MAX_SAFE_INTEGER) - (b.sequenceOnDay ?? Number.MAX_SAFE_INTEGER) ||
  a.woNo - b.woNo ||
  a.seq - b.seq;

const dueOrder = (a: PlanItem, b: PlanItem) =>
  a.jobDueOn.localeCompare(b.jobDueOn) || a.woNo - b.woNo || a.seq - b.seq;

export interface BuildBoardInput {
  readonly weekOf: string;
  readonly today: string;
  readonly machines: ReadonlyArray<Machine>;
  readonly schedule: MachineSchedule;
  readonly unplanned: ReadonlyArray<UnplannedOperation>;
  readonly pending: ReadonlyMap<number, PendingMove>;
  /** Every active machine gets a row, not only planning resources and machines with work. */
  readonly showAllMachines: boolean;
  /**
   * Weeks shown from `weekOf`: 1, or 2 for OrderlineBOX's ten working days on one screen
   * (Machine View). Default 1.
   */
  readonly weeks?: number;
}

export function buildBoard(input: BuildBoardInput): Board {
  const { weekOf, today, machines, schedule, pending } = input;
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const allDays = weekDays(weekOf, input.weeks ?? 1);
  const lastDay = allDays[allDays.length - 1] ?? weekOf;
  const showBehind = weekOf <= today;

  // Every operation once, with pending moves applied.
  const items = new Map<number, PlanItem>();
  for (const op of schedule.operations) {
    if (op.completedAt === null) items.set(op.operationId, fromScheduled(op));
  }
  for (const op of input.unplanned) items.set(op.operationId, fromUnplanned(op));
  for (const move of pending.values()) {
    const item = items.get(move.operationId);
    if (item) {
      items.set(move.operationId, {
        ...item,
        machineCode: move.machineCode,
        plannedOn: move.plannedOn,
        sequenceOnDay: move.plannedOn === null ? null : item.sequenceOnDay,
      });
    }
  }

  for (const [id, item] of items) items.set(id, withFit(item, machines));

  // Capacity per resource and day (the resource machine's calendar).
  const capacity = new Map<string, number>();
  const catchUp = new Set<string>();
  for (const load of schedule.days) {
    capacity.set(`${load.machineCode}|${load.day}`, load.capacityHours);
    if (load.catchUp) catchUp.add(`${load.machineCode}|${load.day}`);
  }

  const cellItems = new Map<string, Array<PlanItem>>();
  const behind = new Map<string, Array<PlanItem>>();
  const unplanned: Array<PlanItem> = [];
  const unplannedByResource = new Map<string, number>();
  const busy = new Set<string>();
  for (const item of items.values()) {
    const resource = resourceOf(item.machineCode, byCode);
    if (item.plannedOn === null) {
      unplanned.push(item);
      unplannedByResource.set(resource, (unplannedByResource.get(resource) ?? 0) + 1);
      busy.add(resource);
      continue;
    }
    if (item.plannedOn < weekOf) {
      if (!showBehind) continue;
      const list = behind.get(resource) ?? [];
      list.push(item);
      behind.set(resource, list);
      busy.add(resource);
      continue;
    }
    if (item.plannedOn > lastDay) continue;
    const key = `${resource}|${item.plannedOn}`;
    const list = cellItems.get(key) ?? [];
    list.push(item);
    cellItems.set(key, list);
    busy.add(resource);
  }

  // Pending moves land where they were dropped; the rest keep the server's run order.
  for (const [key, list] of cellItems) {
    const settled = list.filter((i) => !pending.has(i.operationId)).sort(runOrder);
    const moved = list
      .filter((i) => pending.has(i.operationId))
      .map((i) => ({ item: i, position: pending.get(i.operationId)?.position }));
    for (const { item, position } of moved) {
      settled.splice(Math.min(position ?? settled.length, settled.length), 0, item);
    }
    cellItems.set(key, settled);
  }

  // Weekends show only when some machine works or has work on them.
  const days = allDays.filter((day) => {
    if (!isWeekend(day)) return true;
    for (const [key, hours] of capacity) if (key.endsWith(`|${day}`) && hours > 0) return true;
    for (const key of cellItems.keys()) if (key.endsWith(`|${day}`)) return true;
    return false;
  });

  const resourceCodes = new Set<string>();
  for (const m of machines) {
    if (!m.active || m.planningResourceCode !== null) continue;
    if (input.showAllMachines || m.isPlanningResource || busy.has(m.code))
      resourceCodes.add(m.code);
  }
  for (const code of busy) resourceCodes.add(code);

  const order = (code: string) => byCode.get(code)?.planningSeq ?? Number.MAX_SAFE_INTEGER;
  const rows = [...resourceCodes]
    .sort((a, b) => order(a) - order(b) || a.localeCompare(b))
    .map((code): BoardRow => {
      const self = byCode.get(code);
      const carried = machines
        .filter((m) => m.planningResourceCode === code)
        .sort((a, b) => a.code.localeCompare(b.code));
      const cells = days.map((day): BoardCell => {
        const list = cellItems.get(`${code}|${day}`) ?? [];
        return {
          day,
          items: list,
          plannedHours: list.reduce((s, i) => s + i.estimatedHours, 0),
          capacityHours: capacity.get(`${code}|${day}`) ?? 0,
          catchUp: catchUp.has(`${code}|${day}`),
        };
      });
      return {
        code,
        description: self?.description ?? "",
        machines: self ? [self, ...carried] : carried,
        crewNeeded: self?.operators ?? 0,
        behind: (behind.get(code) ?? []).sort(
          (a, b) => (a.plannedOn ?? "").localeCompare(b.plannedOn ?? "") || runOrder(a, b),
        ),
        cells,
        plannedHours: cells.reduce((s, c) => s + c.plannedHours, 0),
        capacityHours: cells.reduce((s, c) => s + (c.catchUp ? 0 : c.capacityHours), 0),
        unplannedCount: unplannedByResource.get(code) ?? 0,
      };
    });

  return { weekOf, days, rows, showBehind, unplanned: unplanned.sort(dueOrder) };
}

/* ------------------------------------------------------------------------------------------ */
/* Drops                                                                                       */

export type DropCheck =
  | { readonly ok: true; readonly machineCode: string }
  | { readonly ok: false; readonly reason: string };

/**
 * Where an operation would run if dropped on a row: its own machine when the row carries it,
 * else the row's machine for the same operation (a die cut moves from ROT to PFB). Mirrors
 * the server's rule for `moveOperation`.
 */
export function checkDrop(
  item: PlanItem,
  row: BoardRow,
  byCode: ReadonlyMap<string, Machine>,
): DropCheck {
  if (resourceOf(item.machineCode, byCode) === row.code) {
    return { ok: true, machineCode: item.machineCode };
  }
  // A machine kept as its alternate (WIPm002a) first, then one for the same operation.
  const kept = byCode.get(item.machineCode)?.alternates ?? [];
  const same =
    row.machines.find((m) => m.active && kept.some((a) => a.machineCode === m.code)) ??
    (item.operationCode === null
      ? undefined
      : row.machines.find((m) => m.active && m.operationCode === item.operationCode));
  if (!same) {
    return {
      ok: false,
      reason: `${row.code} does not run ${item.operationCode ?? `${item.machineCode} work`}`,
    };
  }
  if (item.bookedQty > 0) {
    return { ok: false, reason: `Job ${item.woNo} has bookings on ${item.machineCode}` };
  }
  return { ok: true, machineCode: same.code };
}

/* ------------------------------------------------------------------------------------------ */
/* Flags                                                                                       */

export type Flag = "behind" | "overdue" | "after-due" | "before-previous" | "no-fit";

/** What is wrong with an operation where it is planned, worst first. */
export function flagsOf(item: PlanItem, today: string): ReadonlyArray<Flag> {
  const flags: Array<Flag> = [];
  if (item.plannedOn !== null && item.plannedOn < today) flags.push("behind");
  if (item.jobDueOn < today) flags.push("overdue");
  else if (item.plannedOn !== null && item.plannedOn > item.jobDueOn) flags.push("after-due");
  if (
    item.plannedOn !== null &&
    item.previousPlannedOn !== null &&
    item.plannedOn < item.previousPlannedOn
  ) {
    flags.push("before-previous");
  }
  if (item.misfits.length > 0) flags.push("no-fit");
  return flags;
}

export const flagLabel: Record<Flag, string> = {
  behind: "Behind",
  overdue: "Overdue",
  "after-due": "After due",
  "before-previous": "Before previous op",
  "no-fit": "Sheet doesn't fit",
};

/** "due in 3 days" / "due today" / "2 days late", for drawer cards. */
export const dueIn = (dueOn: string, today: string): string => {
  const diff = daysBetween(today, dueOn);
  if (diff === 0) return "due today";
  if (diff === 1) return "due tomorrow";
  if (diff > 0) return `due in ${diff} days`;
  return diff === -1 ? "1 day late" : `${-diff} days late`;
};

/** A sheet as width × length in inches: `29.25" × 46"`. */
export const sheetText = (sheet: SheetSize) =>
  `${inches(sheet.width16ths)} × ${inches(sheet.length16ths)}`;

/** "wider than 34", shorter than 35"" for a sheet outside a machine's limits. */
export const misfitText = (misfits: ReadonlyArray<SheetMisfit>) =>
  misfits
    .map((m) => {
      const word =
        m.dimension === "width"
          ? m.limit === "max"
            ? "wider than"
            : "narrower than"
          : m.limit === "max"
            ? "longer than"
            : "shorter than";
      return `${word} ${inches(m.limit16ths)}`;
    })
    .join(", ");

/** One sentence on why an operation's sheet does not fit its machine, and where it would. */
export const fitWarning = (item: Pick<PlanItem, "machineCode" | "sheet" | "misfits" | "fitsOn">) =>
  item.misfits.length === 0 || item.sheet === null
    ? null
    : `The ${sheetText(item.sheet)} sheet is ${misfitText(item.misfits)} for ${item.machineCode}. ${
        item.fitsOn.length > 0
          ? `It fits ${item.fitsOn.join(", ")}.`
          : "No other machine for this work takes it."
      }`;
