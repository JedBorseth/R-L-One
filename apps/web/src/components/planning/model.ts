import {
  arrivesAfterRun,
  type IsoDate,
  type JobBoardStatus,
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
 * The plan as plain data, for the board (a row per planning resource, a column per day) and the
 * lanes (a column per resource, its steps in order), with the drawer of steps nobody has planned.
 * A planning resource is a physical machine and the costing codes it carries: JSP carries JMP.
 */

type Dates = "jobDueOn" | "previousPlannedOn";

/** An operation on the board or in the drawer. */
export interface PlanItem
  extends Omit<UnplannedOperation, Dates | "jobSheetPrinted" | `sheet${string}16ths`>,
    Partial<Pick<ScheduledOperation, "wholeHours" | "customerRef" | "route">> {
  readonly jobDueOn: string;
  readonly previousPlannedOn: string | null;
  /** Null in the drawer. */
  readonly plannedOn: string | null;
  readonly sequenceOnDay: number | null;
  readonly dateLocked: boolean;
  /** Finished: it stays on its day for the record, and does not move. */
  readonly done?: boolean;
  /** The job's board sheet; null when the spec does not say. */
  readonly sheet: SheetSize | null;
  /** How the sheet is outside its machine's limits; empty when it fits. */
  readonly misfits: ReadonlyArray<SheetMisfit>;
  /** Other machines for the same work that the sheet fits (when it does not fit its own). */
  readonly fitsOn: ReadonlyArray<string>;
}

export const sumOf = <A>(items: ReadonlyArray<A>, amount: (item: A) => number) =>
  items.reduce((sum, item) => sum + amount(item), 0);

/** `items` by what `keyOf` says of each, in their own order. */
export const grouped = <A>(items: Iterable<A>, keyOf: (item: A) => string) => {
  const groups = new Map<string, Array<A>>();
  for (const item of items) {
    const group = groups.get(keyOf(item));
    if (group) group.push(item);
    else groups.set(keyOf(item), [item]);
  }
  return groups;
};

/**
 * Machines that can take an operation off `machineCode` and that the sheet fits: its kept
 * alternates (WIPm002a) in their order, then those on its resource or with its operation code.
 */
function fittingAlternatives(
  machineCode: string,
  operationCode: string | null,
  sheet: SheetSize | null,
  machines: ReadonlyArray<Machine>,
): ReadonlyArray<string> {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const resource = resourceOf(machineCode, byCode);
  const fits = (m: Machine | undefined) =>
    m?.active === true && m.code !== machineCode && sheetMisfits(m, sheet).length === 0;
  const current = byCode.get(machineCode);
  const kept = current ? keptAlternates(current, sheet?.width16ths ?? null) : [];
  const worked = machines.filter(
    (m) =>
      resourceOf(m.code, byCode) === resource ||
      (operationCode !== null && m.operationCode === operationCode),
  );
  const codes = new Set([...kept, ...worked.map((m) => m.code).sort()]);
  return [...codes].filter((code) => fits(byCode.get(code)));
}

/** An item's fit on its (possibly new) machine. */
export function withFit(item: PlanItem, machines: ReadonlyArray<Machine>): PlanItem {
  const { machineCode, operationCode, sheet } = item;
  const machine = machines.find((m) => m.code === machineCode);
  const misfits = machine ? sheetMisfits(machine, sheet) : [];
  const fitsOn =
    misfits.length === 0 ? [] : fittingAlternatives(machineCode, operationCode, sheet, machines);
  return { ...item, misfits, fitsOn };
}

const fitNotChecked = (op: ScheduledOperation | UnplannedOperation) => ({
  sheet:
    op.sheetWidth16ths === null || op.sheetLength16ths === null
      ? null
      : { width16ths: op.sheetWidth16ths, length16ths: op.sheetLength16ths },
  misfits: [],
  fitsOn: [],
});

export const fromScheduled = (op: ScheduledOperation): PlanItem => ({
  ...op,
  ...fitNotChecked(op),
  done: op.completedAt !== null,
});

export const fromUnplanned = (op: UnplannedOperation): PlanItem => ({
  ...op,
  ...fitNotChecked(op),
  plannedOn: null,
  sequenceOnDay: null,
  dateLocked: false,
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
  if (planned && planned.completedAt !== null) return true;
  if ((planned !== undefined) === lists.unplanned.some(isIt)) return false;
  const was = move.item;
  // Still where it was: an old answer, unless only its place in the day was to change and has.
  // Anywhere else it is this move, or somebody else's since.
  return planned === undefined
    ? was.plannedOn !== null
    : planned.plannedOn !== was.plannedOn ||
        planned.machineCode !== was.machineCode ||
        planned.sequenceOnDay !== was.sequenceOnDay;
}

/** 0 on a Sunday. */
const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();

/** The Monday on or before `iso`. */
export const mondayOf = (iso: string): string => addDays(iso, -((weekdayOf(iso) + 6) % 7));

export const isMonday = (iso: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(iso) && weekdayOf(iso) === 1;

const isWeekend = (iso: string) => weekdayOf(iso) % 6 === 0;

/** What a row of the board and a lane both say of their planning resource. */
interface PlanLine {
  /** The machine it stands for. */
  readonly code: string;
  readonly description: string;
  /** Machines planned on it: the resource first, then those it carries. */
  readonly machines: ReadonlyArray<Machine>;
  /** Operators the resource needs (its crew size). */
  readonly crewNeeded: number;
  readonly plannedHours: number;
  /** Operations of this resource waiting in the drawer. */
  readonly unplannedCount: number;
}

/** A resource's day: hours planned against its working hours. */
export interface LaneDay {
  /** What is left to run that day, and the whole of what is finished. */
  readonly plannedHours: number;
  /** 0 = closed; undefined when the day is outside the hours fetched. */
  readonly capacityHours: number | undefined;
  /** A catch-up day: plannable by hand, left out of suggestions. */
  readonly catchUp: boolean;
}

export interface BoardCell extends LaneDay {
  readonly day: string;
  readonly items: ReadonlyArray<PlanItem>;
  /** Steps planned that day and finished since. */
  readonly done: ReadonlyArray<PlanItem>;
  readonly capacityHours: number;
}

export interface BoardRow extends PlanLine {
  /** Operations planned before the first day shown and still not done. */
  readonly behind: ReadonlyArray<PlanItem>;
  readonly cells: ReadonlyArray<BoardCell>;
  /** Normal working hours this week (catch-up days left out). */
  readonly capacityHours: number;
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

/**
 * One planning resource as a lane on the lanes board (a Trello-style column): every step
 * planned on it, earliest day first and in each day's run order, with no calendar grid.
 */
export interface Lane extends PlanLine {
  /** Planned steps by day, then run order; days before today first (behind). */
  readonly items: ReadonlyArray<PlanItem>;
  /** Finished steps the schedule holds: today's, on the lanes. */
  readonly done: ReadonlyArray<PlanItem>;
  /** Load per day, for the days with work or fetched hours. */
  readonly days: ReadonlyMap<string, LaneDay>;
}

export interface Lanes {
  readonly lanes: ReadonlyArray<Lane>;
  /** The drawer: operations with no planned day, earliest due first. */
  readonly unplanned: ReadonlyArray<PlanItem>;
}

/** The planning resource a machine is planned on: its own code unless another carries it. */
export const resourceOf = (machineCode: string, byCode: ReadonlyMap<string, Machine>): string =>
  byCode.get(machineCode)?.planningResourceCode ?? machineCode;

type Placed = Pick<PlanItem, "plannedOn" | "sequenceOnDay" | "woNo" | "seq">;

const jobOrder = (a: Placed, b: Placed) => a.woNo - b.woNo || a.seq - b.seq;

/** The order a day's steps run in. */
export const runOrder = (a: Placed, b: Placed) =>
  (a.sequenceOnDay ?? Number.MAX_SAFE_INTEGER) - (b.sequenceOnDay ?? Number.MAX_SAFE_INTEGER) ||
  jobOrder(a, b);

const dayOrder = (a: Placed, b: Placed) =>
  (a.plannedOn ?? "").localeCompare(b.plannedOn ?? "") || runOrder(a, b);

/** The steps still to do by planning resource, earliest day first and in each day's run order. */
export const stepsToDo = (
  operations: ReadonlyArray<ScheduledOperation>,
  machines: ReadonlyArray<Machine>,
): Map<string, Array<ScheduledOperation>> => {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const lines = grouped(
    operations.filter((op) => op.completedAt === null),
    (op) => resourceOf(op.machineCode, byCode),
  );
  for (const line of lines.values()) line.sort(dayOrder);
  return lines;
};

interface PlanInput {
  readonly today: string;
  readonly machines: ReadonlyArray<Machine>;
  readonly schedule: MachineSchedule;
  readonly unplanned: ReadonlyArray<UnplannedOperation>;
  readonly pending: ReadonlyMap<number, PendingMove>;
  /** Every active machine is shown, not only planning resources and machines with work. */
  readonly showAllMachines: boolean;
}

/** Every operation not done, once, with pending moves applied and its fit on its machine. */
function collectItems({ machines, schedule, unplanned, pending }: PlanInput) {
  const items = new Map<number, PlanItem>();
  for (const op of schedule.operations) {
    if (op.completedAt === null) items.set(op.operationId, fromScheduled(op));
  }
  for (const op of unplanned) items.set(op.operationId, fromUnplanned(op));
  for (const { operationId, machineCode, plannedOn, item: pickedUp } of pending.values()) {
    const item = items.get(operationId) ?? pickedUp;
    if (!item) continue;
    const sequenceOnDay = plannedOn === null ? null : item.sequenceOnDay;
    items.set(operationId, { ...item, machineCode, plannedOn, sequenceOnDay });
  }
  return [...items.values()].map((item) => withFit(item, machines));
}

const hoursOf = (items: ReadonlyArray<PlanItem>, done: ReadonlyArray<PlanItem> = []) =>
  sumOf(items, (i) => i.estimatedHours) + sumOf(done, (i) => i.wholeHours ?? i.estimatedHours);

/** A day's items: the server's run order, with pending moves put where they were dropped. */
function withPendingOrder(
  list: ReadonlyArray<PlanItem>,
  pending: ReadonlyMap<number, PendingMove>,
): Array<PlanItem> {
  const settled = list.filter((i) => !pending.has(i.operationId)).sort(runOrder);
  for (const item of list) {
    const move = pending.get(item.operationId);
    if (move) settled.splice(move.position ?? settled.length, 0, item);
  }
  return settled;
}

/** The rows or lanes to show: planning resources, machines with work, or every machine. */
function resourcesShown(
  machines: ReadonlyArray<Machine>,
  busy: ReadonlySet<string>,
  showAllMachines: boolean,
): ReadonlyArray<string> {
  const shown = machines.filter(
    (m) => m.active && m.planningResourceCode === null && (showAllMachines || m.isPlanningResource),
  );
  const seq = new Map(machines.map((m) => [m.code, m.planningSeq]));
  const order = (code: string) => seq.get(code) ?? Number.MAX_SAFE_INTEGER;
  return [...new Set([...shown.map((m) => m.code), ...busy])].sort(
    (a, b) => order(a) - order(b) || a.localeCompare(b),
  );
}

/** The machines a row or lane plans on: the resource first, then those it carries. */
function machinesOf(code: string, machines: ReadonlyArray<Machine>): ReadonlyArray<Machine> {
  const carried = machines
    .filter((m) => m.planningResourceCode === code)
    .sort((a, b) => a.code.localeCompare(b.code));
  return [...machines.filter((m) => m.code === code), ...carried];
}

/** What the board and the lanes are both made from; finished steps count from `doneFrom` on. */
function sortOut(input: PlanInput, doneFrom: string) {
  const { machines, schedule, pending } = input;
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const lineOf = (i: PlanItem) => resourceOf(i.machineCode, byCode);
  const cellOf = (i: PlanItem) => `${lineOf(i)}|${i.plannedOn}`;
  const items = collectItems(input);
  const unplanned = items
    .filter((i) => i.plannedOn === null)
    .sort((a, b) => a.jobDueOn.localeCompare(b.jobDueOn) || jobOrder(a, b));
  const waiting = grouped(unplanned, lineOf);
  const cells = grouped(
    items.filter((i) => i.plannedOn !== null),
    cellOf,
  );
  for (const [key, list] of cells) cells.set(key, withPendingOrder(list, pending));
  const done = schedule.operations
    .filter((op) => op.completedAt !== null && op.plannedOn >= doneFrom)
    .map(fromScheduled)
    .sort(dayOrder);
  const doneCells = grouped(done, cellOf);
  const loads = new Map(schedule.days.map((load) => [`${load.machineCode}|${load.day}`, load]));
  return {
    items,
    unplanned,
    done,
    lineOf,
    /** Every `resource|day` with work on it still to do. */
    cells: [...cells.keys()].sort(),
    dayOf: (code: string, day: string) => {
      const key = `${code}|${day}`;
      const toDo = cells.get(key) ?? [];
      const finished = doneCells.get(key) ?? [];
      const load = loads.get(key);
      return {
        items: toDo,
        done: finished,
        plannedHours: hoursOf(toDo, finished),
        capacityHours: load?.capacityHours,
        catchUp: load?.catchUp === true,
      };
    },
    /** The resources to show, when these steps are on them. */
    linesWith: (steps: ReadonlyArray<PlanItem>) =>
      resourcesShown(machines, new Set(steps.map(lineOf)), input.showAllMachines).map((code) => ({
        code,
        description: byCode.get(code)?.description ?? "",
        machines: machinesOf(code, machines),
        crewNeeded: byCode.get(code)?.operators ?? 0,
        unplannedCount: waiting.get(code)?.length ?? 0,
      })),
  };
}

/** The board of the `weeks` weeks (default 1) from the Monday `weekOf`. */
export function buildBoard(
  input: PlanInput & { readonly weekOf: string; readonly weeks?: number },
): Board {
  const { weekOf, weeks = 1 } = input;
  const plan = sortOut(input, weekOf);
  const allDays = Array.from({ length: 7 * weeks }, (_, i) => addDays(weekOf, i));
  const showBehind = weekOf <= input.today;
  const behind = plan.items
    .filter((i) => showBehind && i.plannedOn !== null && i.plannedOn < weekOf)
    .sort(dayOrder);
  const behindOn = grouped(behind, plan.lineOf);
  const inWeek = [...plan.items, ...plan.done].filter((i) => allDays.includes(i.plannedOn ?? ""));

  // Weekends show only when some machine works or has work on them.
  const days = allDays.filter(
    (day) =>
      !isWeekend(day) ||
      input.schedule.days.some((load) => load.day === day && load.capacityHours > 0) ||
      inWeek.some((i) => i.plannedOn === day),
  );

  const rows = plan.linesWith([...plan.unplanned, ...behind, ...inWeek]).map((line): BoardRow => {
    const cells = days.map((day): BoardCell => {
      const cell = plan.dayOf(line.code, day);
      return { day, ...cell, capacityHours: cell.capacityHours ?? 0 };
    });
    return {
      ...line,
      behind: behindOn.get(line.code) ?? [],
      cells,
      plannedHours: sumOf(cells, (c) => c.plannedHours),
      capacityHours: sumOf(cells, (c) => (c.catchUp ? 0 : c.capacityHours)),
    };
  });
  return { weekOf, days, rows, showBehind, unplanned: plan.unplanned };
}

/** The lanes: what there is to run, and what is finished since `today`. */
export function buildLanes(input: PlanInput): Lanes {
  const plan = sortOut(input, input.today);
  const doneOn = grouped(plan.done, plan.lineOf);
  // Each resource's days, found once rather than by searching every machine's for each lane.
  const daysOn = grouped(
    [
      ...plan.cells.map((key) => key.split("|") as [string, string]),
      ...input.schedule.days.map((load) => [load.machineCode, load.day] as const),
    ],
    ([code]) => code,
  );
  const lanes = plan.linesWith([...plan.items, ...plan.done]).map((line): Lane => {
    const items: Array<PlanItem> = [];
    const days = new Map<string, LaneDay>();
    for (const [, day] of daysOn.get(line.code) ?? []) {
      if (days.has(day)) continue;
      const { items: toDo, done: _, ...load } = plan.dayOf(line.code, day);
      items.push(...toDo);
      days.set(day, load);
    }
    const done = doneOn.get(line.code) ?? [];
    return { ...line, items, done, plannedHours: hoursOf(items), days };
  });
  return { lanes, unplanned: plan.unplanned };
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

/** The cards on either side of where one was dropped in a lane, in front of `before` or at its end. */
const droppedBetween = (
  lane: Pick<Lane, "items">,
  operationId: number,
  before: number | null,
): ReadonlyArray<PlanItem | undefined> => {
  const others = lane.items.filter((i) => i.operationId !== operationId);
  const found = others.findIndex((i) => i.operationId === before);
  const at = found < 0 ? others.length : found;
  return [others[at - 1], others[at]];
};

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
  const sameDay = lane.items.filter((i) => i.operationId !== operationId && i.plannedOn === day);
  const [above, below] = droppedBetween(lane, operationId, before);
  if (below?.plannedOn === day) return sameDay.indexOf(below);
  return above?.plannedOn === day ? sameDay.indexOf(above) + 1 : undefined;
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
  const [above, below] = droppedBetween(lane, operationId, before);
  const day = (below ?? above)?.plannedOn ?? today;
  return day < today ? today : day;
}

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

export type Flag =
  | "behind"
  | "overdue"
  | "after-due"
  | "board-late"
  | "outwork-late"
  | "before-previous"
  | "no-fit";

const isBefore = (day: string | null, other: string | null) =>
  day !== null && other !== null && day < other;

/** What is wrong with an operation where it is planned, worst first. */
export function flagsOf(item: PlanItem, today: string): ReadonlyArray<Flag> {
  const { plannedOn, jobDueOn, board, previousPlannedOn } = item;
  const flags: Array<Flag> = [];
  if (isBefore(plannedOn, today)) flags.push("behind");
  if (jobDueOn < today) flags.push("overdue");
  else if (isBefore(jobDueOn, plannedOn)) flags.push("after-due");
  if (board && !board.inStock && arrivesAfterRun(board.lastDueOn, plannedOn)) {
    flags.push("board-late");
  }
  // The step before it is with a supplier, and comes back after the day this one is planned on.
  if (item.previousMachineCode === "outwork" && arrivesAfterRun(previousPlannedOn, plannedOn)) {
    flags.push("outwork-late");
  } else if (isBefore(plannedOn, previousPlannedOn)) flags.push("before-previous");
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

const MISFIT_WORDS = {
  width: { max: "wider", min: "narrower" },
  length: { max: "longer", min: "shorter" },
};

/** "wider than 34", shorter than 35"" for a sheet outside a machine's limits. */
const misfitText = (misfits: ReadonlyArray<SheetMisfit>) =>
  misfits
    .map((m) => `${MISFIT_WORDS[m.dimension][m.limit]} than ${inches(m.limit16ths)}`)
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

/** The machines with planned work whose run takes no time in the plan, most steps first. */
export function noSpeedWork(
  items: ReadonlyArray<Pick<PlanItem, "machineCode" | "runSpeed" | "remainingQty">>,
): ReadonlyArray<{ readonly machineCode: string; readonly steps: number }> {
  return [...grouped(items.filter(hasNoSpeed), (i) => i.machineCode)]
    .map(([machineCode, { length }]) => ({ machineCode, steps: length }))
    .sort((a, b) => b.steps - a.steps || a.machineCode.localeCompare(b.machineCode));
}

/**
 * Whether a step could run now, as far as RL One knows: every step before it is done, and its job
 * is not on hold, its board issued, held or free in stock (or it needs none), and no die, plates or ink
 * still to come or to repair. CAD not marked ready doesn't hold a job back: the card says when it is.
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
    .sort(dayOrder);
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
