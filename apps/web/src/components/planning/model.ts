import {
  arrivesAfterRun,
  type IsoDate,
  type JobBoard,
  type JobBoardStatus,
  type JobCadReady,
  type JobHold,
  type JobSample,
  type JobStep,
  keptAlternates,
  type Machine,
  type MachineSchedule,
  type PlanMove,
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
  /** Crew-hours still to run. */
  readonly estimatedHours: number;
  /** Crew-hours of the whole step, what is booked included. */
  readonly wholeHours?: number | undefined;
  /** Finished: it stays on its day for the record, and does not move. */
  readonly done?: boolean | undefined;
  readonly jobStatus: string;
  readonly jobDueOn: string;
  readonly orderNo: number | null;
  readonly lineNo: number | null;
  readonly customerPo: string;
  readonly customerCode: string | null;
  readonly customerName: string | null;
  /** The customer is on stop: ask before making it. */
  readonly customerOnStop?: boolean | undefined;
  readonly partNo: string;
  readonly description: string;
  readonly previousMachineCode: string | null;
  readonly previousPlannedOn: string | null;
  /** Its place in the job's route and whether it is the one to run. */
  readonly step?: JobStep | undefined;
  /** The sample the job makes; null or absent for every other job. */
  readonly sample?: JobSample | null | undefined;
  /** Why the job is on hold; null or absent when it is not. */
  readonly hold?: JobHold | null | undefined;
  /** Who marked the job's CAD ready and when; null or absent when nobody has. It stops nothing. */
  readonly cadReady?: JobCadReady | null | undefined;
  /** The job is rush. */
  readonly rush?: boolean | undefined;
  /** The job makes goods again: a return's or a complaint's. */
  readonly redo?: boolean | undefined;
  /** The order line the job is for has shipped in full. */
  readonly orderShipped?: boolean | undefined;
  /** Blanks per hour the step is planned at; 0 when none is set. */
  readonly runSpeed?: number | undefined;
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
  /** Item flags (Setup > Item flags). */
  readonly flagIds?: ReadonlyArray<number> | undefined;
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
  wholeHours: op.wholeHours,
  done: op.completedAt !== null,
  jobStatus: op.jobStatus,
  jobDueOn: op.jobDueOn,
  orderNo: op.orderNo,
  lineNo: op.lineNo,
  customerPo: op.customerPo,
  customerCode: op.customerCode,
  customerName: op.customerName,
  customerOnStop: op.customerOnStop,
  partNo: op.partNo,
  description: op.description,
  previousMachineCode: op.previousMachineCode,
  previousPlannedOn: op.previousPlannedOn,
  sample: op.sample,
  hold: op.hold,
  cadReady: op.cadReady,
  rush: op.rush,
  redo: op.redo,
  orderShipped: op.orderShipped,
  runSpeed: op.runSpeed,
  step: op.step,
  sheet: sheetOf(op),
  misfits: [],
  fitsOn: [],
  board: op.board ?? null,
  customerRef: op.customerRef ?? "",
  route: op.route ?? "",
  flagIds: op.flagIds,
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
  customerOnStop: op.customerOnStop,
  partNo: op.partNo,
  description: op.description,
  previousMachineCode: op.previousMachineCode,
  previousPlannedOn: op.previousPlannedOn,
  sample: op.sample,
  hold: op.hold,
  cadReady: op.cadReady,
  rush: op.rush,
  redo: op.redo,
  orderShipped: op.orderShipped,
  runSpeed: op.runSpeed,
  step: op.step,
  sheet: sheetOf(op),
  misfits: [],
  fitsOn: [],
  board: op.board ?? null,
  flagIds: op.flagIds,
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
  /** The card as it was picked up, to show while the step is in neither list. */
  readonly item?: PlanItem;
}

/**
 * Whether the lists just loaded know of a move that was saved. An answer asked for before the save
 * still has the step where it was, and the plan and the drawer come in one after the other, so for
 * a moment it can be in both or in neither. Until they agree the card stays where it was dropped.
 */
export function moveIsIn(
  move: PendingMove & { readonly item: PlanItem },
  lists: {
    readonly schedule: MachineSchedule;
    readonly unplanned: ReadonlyArray<UnplannedOperation>;
  },
): boolean {
  const isIt = (o: { readonly operationId: number }) => o.operationId === move.operationId;
  const planned = lists.schedule.operations.find(isIt);
  if (planned !== undefined && planned.completedAt !== null) return true;
  if ((planned !== undefined) === lists.unplanned.some(isIt)) return false;
  const at = (day: string | null, machineCode: string) =>
    day === null ? "" : `${machineCode}|${day}`;
  const now = planned ? at(planned.plannedOn, planned.machineCode) : "";
  // Still where it was: an old answer, unless only its place in the day was to change and has.
  // Anywhere else it is this move, or somebody else's since.
  return (
    now !== at(move.item.plannedOn, move.item.machineCode) ||
    (planned !== undefined && planned.sequenceOnDay !== move.item.sequenceOnDay)
  );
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
  /** Steps planned that day and finished since. */
  readonly done: ReadonlyArray<PlanItem>;
  /** What is left to run of `items`, and the whole of `done`. */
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

/** Every operation not done, once, with pending moves applied and its fit on its machine. */
function collectItems(input: {
  readonly machines: ReadonlyArray<Machine>;
  readonly schedule: MachineSchedule;
  readonly unplanned: ReadonlyArray<UnplannedOperation>;
  readonly pending: ReadonlyMap<number, PendingMove>;
}): Map<number, PlanItem> {
  const { machines, schedule, pending } = input;
  const items = new Map<number, PlanItem>();
  for (const op of schedule.operations) {
    if (op.completedAt === null) items.set(op.operationId, fromScheduled(op));
  }
  for (const op of input.unplanned) items.set(op.operationId, fromUnplanned(op));
  for (const move of pending.values()) {
    const item = items.get(move.operationId) ?? move.item;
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
  return items;
}

/** Finished steps the schedule holds, by `resource|day`, in the order they were to run. */
function doneByCell(
  schedule: MachineSchedule,
  byCode: ReadonlyMap<string, Machine>,
): ReadonlyMap<string, ReadonlyArray<PlanItem>> {
  const done = new Map<string, Array<PlanItem>>();
  for (const op of schedule.operations) {
    if (op.completedAt === null) continue;
    const key = `${resourceOf(op.machineCode, byCode)}|${op.plannedOn}`;
    const list = done.get(key);
    if (list === undefined) done.set(key, [fromScheduled(op)]);
    else list.push(fromScheduled(op));
  }
  for (const list of done.values()) list.sort(runOrder);
  return done;
}

const hoursOf = (items: ReadonlyArray<PlanItem>, done: ReadonlyArray<PlanItem>) =>
  items.reduce((s, i) => s + i.estimatedHours, 0) +
  done.reduce((s, i) => s + (i.wholeHours ?? i.estimatedHours), 0);

/** Capacity per resource and day (the resource machine's calendar), keyed `code|day`. */
function capacityOf(schedule: MachineSchedule) {
  const capacity = new Map<string, number>();
  const catchUp = new Set<string>();
  for (const load of schedule.days) {
    capacity.set(`${load.machineCode}|${load.day}`, load.capacityHours);
    if (load.catchUp) catchUp.add(`${load.machineCode}|${load.day}`);
  }
  return { capacity, catchUp };
}

/** A day's items: the server's run order, with pending moves put where they were dropped. */
function withPendingOrder(
  list: ReadonlyArray<PlanItem>,
  pending: ReadonlyMap<number, PendingMove>,
): Array<PlanItem> {
  const settled = list.filter((i) => !pending.has(i.operationId)).sort(runOrder);
  const moved = list
    .filter((i) => pending.has(i.operationId))
    .map((i) => ({ item: i, position: pending.get(i.operationId)?.position }));
  for (const { item, position } of moved) {
    settled.splice(Math.min(position ?? settled.length, settled.length), 0, item);
  }
  return settled;
}

/** The rows or lanes to show: planning resources, machines with work, or every machine. */
function resourcesShown(
  machines: ReadonlyArray<Machine>,
  busy: ReadonlySet<string>,
  showAllMachines: boolean,
): ReadonlyArray<string> {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const codes = new Set<string>();
  for (const m of machines) {
    if (!m.active || m.planningResourceCode !== null) continue;
    if (showAllMachines || m.isPlanningResource || busy.has(m.code)) codes.add(m.code);
  }
  for (const code of busy) codes.add(code);
  const order = (code: string) => byCode.get(code)?.planningSeq ?? Number.MAX_SAFE_INTEGER;
  return [...codes].sort((a, b) => order(a) - order(b) || a.localeCompare(b));
}

/** The machines a row or lane plans on: the resource first, then those it carries. */
function machinesOf(code: string, machines: ReadonlyArray<Machine>): ReadonlyArray<Machine> {
  const self = machines.find((m) => m.code === code);
  const carried = machines
    .filter((m) => m.planningResourceCode === code)
    .sort((a, b) => a.code.localeCompare(b.code));
  return self ? [self, ...carried] : carried;
}

export function buildBoard(input: BuildBoardInput): Board {
  const { weekOf, today, machines, schedule, pending } = input;
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const allDays = weekDays(weekOf, input.weeks ?? 1);
  const lastDay = allDays[allDays.length - 1] ?? weekOf;
  const showBehind = weekOf <= today;
  const items = collectItems(input);
  const { capacity, catchUp } = capacityOf(schedule);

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

  const done = doneByCell(schedule, byCode);
  for (const key of done.keys()) {
    const [resource = "", day = ""] = key.split("|");
    if (day >= weekOf && day <= lastDay) busy.add(resource);
  }

  // Pending moves land where they were dropped; the rest keep the server's run order.
  for (const [key, list] of cellItems) cellItems.set(key, withPendingOrder(list, pending));

  // Weekends show only when some machine works or has work on them.
  const days = allDays.filter((day) => {
    if (!isWeekend(day)) return true;
    for (const [key, hours] of capacity) if (key.endsWith(`|${day}`) && hours > 0) return true;
    for (const key of cellItems.keys()) if (key.endsWith(`|${day}`)) return true;
    for (const key of done.keys()) if (key.endsWith(`|${day}`)) return true;
    return false;
  });

  const rows = resourcesShown(machines, busy, input.showAllMachines).map((code): BoardRow => {
    const self = byCode.get(code);
    const cells = days.map((day): BoardCell => {
      const list = cellItems.get(`${code}|${day}`) ?? [];
      const finished = done.get(`${code}|${day}`) ?? [];
      return {
        day,
        items: list,
        done: finished,
        plannedHours: hoursOf(list, finished),
        capacityHours: capacity.get(`${code}|${day}`) ?? 0,
        catchUp: catchUp.has(`${code}|${day}`),
      };
    });
    return {
      code,
      description: self?.description ?? "",
      machines: machinesOf(code, machines),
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
/* Lanes                                                                                       */

/** A day's load on a lane: hours planned against the resource's hours. */
export interface LaneDay {
  /** What is left to run that day, and the whole of what is finished. */
  readonly plannedHours: number;
  /** 0 = closed; undefined when the day is outside the hours fetched. */
  readonly capacityHours: number | undefined;
  readonly catchUp: boolean;
}

/**
 * One planning resource as a lane on the lanes board (a Trello-style column): every step
 * planned on it, earliest day first and in each day's run order, with no calendar grid.
 */
export interface Lane {
  readonly code: string;
  readonly description: string;
  /** Machines planned in this lane: the resource first, then those it carries (JSP: JMP, JLP). */
  readonly machines: ReadonlyArray<Machine>;
  readonly crewNeeded: number;
  /** Planned steps by day, then run order; days before today first (behind). */
  readonly items: ReadonlyArray<PlanItem>;
  /** Finished steps the schedule holds: today's, on the lanes. */
  readonly done: ReadonlyArray<PlanItem>;
  readonly plannedHours: number;
  /** Load per day, for the days with work or fetched hours. */
  readonly days: ReadonlyMap<string, LaneDay>;
  /** Operations of this resource waiting in the drawer. */
  readonly unplannedCount: number;
}

export interface Lanes {
  readonly lanes: ReadonlyArray<Lane>;
  /** The drawer: operations with no planned day, earliest due first. */
  readonly unplanned: ReadonlyArray<PlanItem>;
}

export interface BuildLanesInput {
  /** Finished steps planned before it are left off: the lanes are what there is to run. */
  readonly today: string;
  readonly machines: ReadonlyArray<Machine>;
  readonly schedule: MachineSchedule;
  readonly unplanned: ReadonlyArray<UnplannedOperation>;
  readonly pending: ReadonlyMap<number, PendingMove>;
  readonly showAllMachines: boolean;
}

export function buildLanes(input: BuildLanesInput): Lanes {
  const { machines, schedule, pending } = input;
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const items = collectItems(input);
  const { capacity, catchUp } = capacityOf(schedule);
  // Each resource's days, found once rather than by searching every machine's for each lane.
  const daysByResource = new Map<string, Array<MachineSchedule["days"][number]>>();
  for (const load of schedule.days) {
    const list = daysByResource.get(load.machineCode);
    if (list === undefined) daysByResource.set(load.machineCode, [load]);
    else list.push(load);
  }

  const byDay = new Map<string, Map<string, Array<PlanItem>>>();
  const unplanned: Array<PlanItem> = [];
  const unplannedByResource = new Map<string, number>();
  const busy = new Set<string>();
  for (const item of items.values()) {
    const resource = resourceOf(item.machineCode, byCode);
    busy.add(resource);
    if (item.plannedOn === null) {
      unplanned.push(item);
      unplannedByResource.set(resource, (unplannedByResource.get(resource) ?? 0) + 1);
      continue;
    }
    const days = byDay.get(resource) ?? new Map<string, Array<PlanItem>>();
    const list = days.get(item.plannedOn) ?? [];
    list.push(item);
    days.set(item.plannedOn, list);
    byDay.set(resource, days);
  }

  const done = new Map(doneByCell(schedule, byCode));
  const doneIn = new Map<string, Array<PlanItem>>();
  for (const [key, list] of done) {
    const [resource = "", day = ""] = key.split("|");
    if (day < input.today) {
      done.delete(key);
      continue;
    }
    busy.add(resource);
    doneIn.set(resource, [...(doneIn.get(resource) ?? []), ...list]);
  }

  const lanes = resourcesShown(machines, busy, input.showAllMachines).map((code): Lane => {
    const self = byCode.get(code);
    const days = byDay.get(code) ?? new Map<string, Array<PlanItem>>();
    const laneItems: Array<PlanItem> = [];
    const loads = new Map<string, LaneDay>();
    for (const day of [...days.keys()].sort()) {
      const list = withPendingOrder(days.get(day) ?? [], pending);
      laneItems.push(...list);
      loads.set(day, {
        plannedHours: hoursOf(list, done.get(`${code}|${day}`) ?? []),
        capacityHours: capacity.get(`${code}|${day}`),
        catchUp: catchUp.has(`${code}|${day}`),
      });
    }
    for (const load of daysByResource.get(code) ?? []) {
      if (loads.has(load.day)) continue;
      loads.set(load.day, {
        plannedHours: hoursOf([], done.get(`${code}|${load.day}`) ?? []),
        capacityHours: load.capacityHours,
        catchUp: load.catchUp,
      });
    }
    return {
      code,
      description: self?.description ?? "",
      machines: machinesOf(code, machines),
      crewNeeded: self?.operators ?? 0,
      items: laneItems,
      done: (doneIn.get(code) ?? []).sort(
        (a, b) => (a.plannedOn ?? "").localeCompare(b.plannedOn ?? "") || runOrder(a, b),
      ),
      plannedHours: laneItems.reduce((s, i) => s + i.estimatedHours, 0),
      days: loads,
      unplannedCount: unplannedByResource.get(code) ?? 0,
    };
  });

  return { lanes, unplanned: unplanned.sort(dueOrder) };
}

/**
 * The day a step planned on `day` really goes on: `day` when the machine works then, else its
 * next normal working day (`plannableDay` on the server). Null when the hours fetched don't say.
 */
export function landsOn(
  days: ReadonlyMap<string, Pick<LaneDay, "capacityHours" | "catchUp">>,
  day: string,
): string | null {
  for (let on = day; ; on = addDays(on, 1)) {
    const load = days.get(on);
    if (load?.capacityHours === undefined) return null;
    if (load.capacityHours > 0 && (on === day || !load.catchUp)) return on;
  }
}

/**
 * Where a card dropped into a lane goes in its day's run order, once a day is chosen: in front
 * of the card it was dropped on when that card is on the day, after the card above it when
 * that one is, else last. `before` is the card it was dropped on; null = the lane's end.
 */
export function lanePosition(
  lane: Pick<Lane, "items">,
  operationId: number,
  before: number | null,
  day: string,
): number | undefined {
  const others = lane.items.filter((i) => i.operationId !== operationId);
  const sameDay = others.filter((i) => i.plannedOn === day);
  const at = before === null ? others.length : others.findIndex((i) => i.operationId === before);
  const next = at >= 0 ? others[at] : undefined;
  if (next?.plannedOn === day) return sameDay.indexOf(next);
  const previous = others[(at >= 0 ? at : others.length) - 1];
  if (previous?.plannedOn === day) return sameDay.indexOf(previous) + 1;
  return undefined;
}

/**
 * The day a card dropped into a lane most likely belongs on: the day of the card it was
 * dropped on, else of the card above it, never before today; today in an empty lane.
 */
export function laneDropDay(
  lane: Pick<Lane, "items">,
  operationId: number,
  before: number | null,
  today: string,
): string {
  const others = lane.items.filter((i) => i.operationId !== operationId);
  const at = before === null ? others.length : others.findIndex((i) => i.operationId === before);
  const near = (at >= 0 ? others[at] : undefined) ?? others[(at >= 0 ? at : others.length) - 1];
  const day = near?.plannedOn ?? today;
  return day < today ? today : day;
}

/* ------------------------------------------------------------------------------------------ */
/* Drops                                                                                       */

export type DropCheck =
  | { readonly ok: true; readonly machineCode: string }
  | { readonly ok: false; readonly reason: string };

/** "GUL (Guillotine)": a machine by the name people know it by. */
const machineWords = (code: string, byCode: ReadonlyMap<string, Machine>) => {
  const description = byCode.get(code)?.description;
  return description ? `${code} (${description})` : code;
};

/**
 * Where an operation would run if dropped on a row: its own machine when the row carries it,
 * else the row's machine for the same operation (a die cut moves from ROT to PFB). Mirrors
 * the server's rule for `moveOperation`.
 */
export function checkDrop(
  item: PlanItem,
  row: Pick<BoardRow, "code" | "machines">,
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
      reason: `${machineWords(row.code, byCode)} does not do the work of ${machineWords(item.machineCode, byCode)}. To run it there anyway, open the job and press Change machine on the step`,
    };
  }
  if (item.bookedQty > 0) {
    return { ok: false, reason: `Job ${item.woNo} has bookings on ${item.machineCode}` };
  }
  return { ok: true, machineCode: same.code };
}

/* ------------------------------------------------------------------------------------------ */
/* Flags                                                                                       */

export type Flag =
  | "behind"
  | "overdue"
  | "after-due"
  | "board-late"
  | "outwork-late"
  | "before-previous"
  | "no-fit";

/** The step before it is with a supplier, and comes back after the day this one is planned on. */
const outworkLate = (item: PlanItem) =>
  item.previousMachineCode === "outwork" && arrivesAfterRun(item.previousPlannedOn, item.plannedOn);

/** What is wrong with an operation where it is planned, worst first. */
export function flagsOf(item: PlanItem, today: string): ReadonlyArray<Flag> {
  const flags: Array<Flag> = [];
  if (item.plannedOn !== null && item.plannedOn < today) flags.push("behind");
  if (item.jobDueOn < today) flags.push("overdue");
  else if (item.plannedOn !== null && item.plannedOn > item.jobDueOn) flags.push("after-due");
  if (item.board && !item.board.inStock && arrivesAfterRun(item.board.lastDueOn, item.plannedOn)) {
    flags.push("board-late");
  }
  if (outworkLate(item)) flags.push("outwork-late");
  else if (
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
  "board-late": "Board due after it runs",
  "outwork-late": "Outside work back after it runs",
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

/* ------------------------------------------------------------------------------------------ */
/* No speed set                                                                                */

/** Work whose run takes no time in the plan, because its step has no run speed. */
export interface NoSpeedWork {
  readonly machineCode: string;
  readonly steps: number;
}

/**
 * Whether a step's run counts no hours: machines brought over from the old system have no speed
 * until someone sets it. A step with nothing left to run is no worse for it.
 */
export const hasNoSpeed = (item: Pick<PlanItem, "runSpeed" | "remainingQty">): boolean =>
  item.runSpeed !== undefined && item.runSpeed <= 0 && item.remainingQty > 0;

/** Of a line's machines, those with no run speed, or with planned work that has none. */
export const machinesWithoutSpeed = (
  machines: ReadonlyArray<Machine>,
  items: ReadonlyArray<PlanItem>,
): ReadonlyArray<string> => [
  ...new Set([
    ...machines.filter((m) => m.active && m.runSpeed <= 0).map((m) => m.code),
    ...noSpeedWork(items).map((w) => w.machineCode),
  ]),
];

/** The machines with such work, most steps first. */
export function noSpeedWork(
  items: ReadonlyArray<Pick<PlanItem, "machineCode" | "runSpeed" | "remainingQty">>,
): ReadonlyArray<NoSpeedWork> {
  const steps = new Map<string, number>();
  for (const item of items) {
    if (hasNoSpeed(item)) steps.set(item.machineCode, (steps.get(item.machineCode) ?? 0) + 1);
  }
  return [...steps]
    .map(([machineCode, n]) => ({ machineCode, steps: n }))
    .sort((a, b) => b.steps - a.steps || a.machineCode.localeCompare(b.machineCode));
}

/* ------------------------------------------------------------------------------------------ */
/* Ready to run                                                                                */

/**
 * Whether a step could run now, as far as RL One knows: every step before it is done, and its job
 * is not on hold, its board issued, held or
 * free in stock (or it needs none), and no die, plates or ink still to come or to repair. CAD
 * not marked ready doesn't hold a job back: the card says when it is.
 * `status` is absent for a job with nothing to watch.
 */
export const readyToRun = (
  job: Pick<PlanItem, "hold" | "board" | "step">,
  status: Pick<JobBoardStatus, "tooling" | "ink"> | undefined,
): boolean =>
  job.step?.state !== "later" &&
  !job.hold &&
  (job.board == null || job.board.inStock) &&
  (status === undefined || (status.tooling.length === 0 && status.ink.length === 0));

/* ------------------------------------------------------------------------------------------ */
/* Moving several steps at once                                                                */

/** The planning lines: machines that carry their own work, with those planned on them. */
export const planningLines = (
  machines: ReadonlyArray<Machine>,
): ReadonlyArray<Pick<BoardRow, "code" | "description" | "machines">> =>
  machines
    .filter((m) => m.active && m.planningResourceCode === null)
    .sort((a, b) => a.planningSeq - b.planningSeq || a.code.localeCompare(b.code))
    .map((m) => ({
      code: m.code,
      description: m.description,
      machines: machinesOf(m.code, machines),
    }));

/** Steps still to do on a planning line from a day to another, in the order they run. */
export const stepsOnLine = (
  schedule: MachineSchedule,
  line: string,
  from: string,
  to: string,
  machines: ReadonlyArray<Machine>,
): ReadonlyArray<PlanItem> => {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  return schedule.operations
    .filter(
      (op) =>
        op.completedAt === null &&
        op.plannedOn >= from &&
        op.plannedOn <= to &&
        resourceOf(op.machineCode, byCode) === line,
    )
    .map(fromScheduled)
    .sort((a, b) => (a.plannedOn ?? "").localeCompare(b.plannedOn ?? "") || runOrder(a, b));
};

/** Which day each step goes to: as it is, all on one, or each so many working days later. */
export type BulkDay =
  | { readonly kind: "keep" }
  | { readonly kind: "on"; readonly day: string }
  | { readonly kind: "later"; readonly workingDays: number };

/**
 * `day` moved on by `count` of the line's normal working days (catch-up days left out). Past the
 * days the schedule holds, Monday to Friday count.
 */
export function workingDaysLater(
  schedule: Pick<MachineSchedule, "days">,
  line: string,
  day: string,
  count: number,
): string {
  const works = new Map(
    schedule.days
      .filter((d) => d.machineCode === line)
      .map((d) => [d.day as string, d.capacityHours > 0 && !d.catchUp]),
  );
  let at = day;
  // A line with no working days at all still ends, a year out.
  for (let left = count, tries = 0; left > 0 && tries < 366; tries++) {
    at = addDays(at, 1);
    if (works.get(at) ?? !isWeekend(at)) left -= 1;
  }
  return at;
}

/**
 * The moves that put `items` on `line` (null: each stays on its machine) and on their new days,
 * in the order they run now, so they keep it at the end of each day. A step that would not move
 * is left out. Every item must pass `checkDrop` for the line.
 */
export function bulkMoves(input: {
  readonly items: ReadonlyArray<PlanItem>;
  readonly line: Pick<BoardRow, "code" | "machines"> | null;
  readonly day: BulkDay;
  readonly schedule: Pick<MachineSchedule, "days">;
  readonly machines: ReadonlyArray<Machine>;
}): ReadonlyArray<PlanMove> {
  const byCode = new Map(input.machines.map((m) => [m.code, m]));
  return input.items.flatMap((item): ReadonlyArray<PlanMove> => {
    if (item.plannedOn === null) return [];
    const check =
      input.line === null
        ? ({ ok: true, machineCode: item.machineCode } as const)
        : checkDrop(item, input.line, byCode);
    if (!check.ok) return [];
    const plannedOn =
      input.day.kind === "keep"
        ? item.plannedOn
        : input.day.kind === "on"
          ? input.day.day
          : workingDaysLater(
              input.schedule,
              resourceOf(check.machineCode, byCode),
              item.plannedOn,
              input.day.workingDays,
            );
    const newMachine = check.machineCode !== item.machineCode;
    if (!newMachine && plannedOn === item.plannedOn) return [];
    return [
      {
        operationId: item.operationId,
        plannedOn: plannedOn as IsoDate,
        ...(newMachine ? { machineCode: check.machineCode } : {}),
        was: { plannedOn: item.plannedOn as IsoDate, machineCode: item.machineCode },
      },
    ];
  });
}
