import {
  type Announcements,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  type DragStartEvent,
  MeasuringStrategy,
} from "@dnd-kit/core";
import { useAtomSet } from "@effect/atom-react";
import {
  type CrewAssignment,
  type IsoDate,
  JobStep,
  type Machine,
  type MachineSchedule,
  type PlanMove,
  type PlanShift,
  type PlanSuggestion,
  type ReferenceCode,
  sheetMisfits,
  type UnplannedOperation,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import {
  ClockIcon,
  GaugeIcon,
  InboxIcon,
  type LucideIcon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  UsersIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { useSetCadReady } from "@/components/production/cad-ready";

import { useReleaseJob } from "@/components/production/job-hold";
import { StepLine } from "@/components/production/job-step";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { addDays, formatDate, formatInteger, formatNumber, formatPercent } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import {
  acceptPlanSuggestionsAtom,
  copyWeekCrewAtom,
  crewKey,
  lookupPlanMovesAtom,
  moveOperationAtom,
  planOperationAtom,
  productionKey,
  setMachineCrewAtom,
  unplanOperationAtom,
} from "@/rpc/production";
import {
  BoardContext,
  type BoardContextValue,
  type IsHidden,
  PlanningBoard,
  type PlanningFocus,
} from "./board";
import type { DayChoice, DayRequest } from "./day-dialog";
import { type DragData, type DropData, planningCollisions } from "./dnd";
import { OperatorBadge, PlanningDrawer } from "./drawer";
import { HoursBoard } from "./hours";
import { LaneCardBody, LanesBoard } from "./lanes";
import {
  type Board,
  type BoardRow,
  buildBoard,
  buildLanes,
  checkDrop,
  fittingAlternatives,
  fitWarning,
  type Lane,
  landsOn,
  laneDropDay,
  lanePosition,
  mondayOf,
  moveIsIn,
  type PendingMove,
  type PlanItem,
} from "./model";
import { BoardCard } from "./op-card";
import { afterDue, hasLaterSteps, type Shift, ShiftList, usePlanSaved } from "./plan-shifts";
import { boardAutoScroll, useCardSensors } from "./sensors";

const HoldJobDialog = openedLater(() =>
  import("@/components/production/hold-job-dialog").then((m) => m.HoldJobDialog),
);
const DayDialog = openedLater(() => import("./day-dialog").then((m) => m.DayDialog));

/** The step the legend shows: the first of two, running now. */
const LEGEND_STEP = new JobStep({ no: 1, of: 2, state: "current", waitsFor: null });

/** The calendar (machines by days), the lanes (a column per machine, jobs by day) or the hours. */
export type PlanningLayout = "calendar" | "lanes" | "hours";

/** Where a card was when the planner picked it up, for the save to notice it has moved since. */
const placeOf = (item: PlanItem) => ({
  plannedOn: item.plannedOn as IsoDate | null,
  machineCode: item.machineCode,
});

/** A day asked for, and where in the lane the card was dropped (null: the end; undefined: nowhere). */
interface AskedDay extends DayRequest {
  readonly before: number | null | undefined;
}

/** A dropped card that would push its job's later steps, waiting for the planner's yes or no. */
interface AskedFollowers {
  readonly item: PlanItem;
  readonly machineCode: string;
  readonly day: string;
  readonly followed: ReadonlyArray<PlanShift>;
  readonly answer: (yes: boolean) => void;
}

/** A move on screen before the plan loaded shows it; `settled` once the server has saved it. */
interface Pending extends PendingMove {
  readonly item: PlanItem;
  readonly settled: boolean;
  /** Which drop it was: a card can be moved again before the first is in. */
  readonly drop: number;
}

/** The longest a saved move is held on screen without the plan showing it. */
const HOLD_MOVE_MS = 6_000;

const nothingHidden: IsHidden = () => false;

/** How much `isHidden` leaves out of the weeks shown, Behind and the drawer. */
export interface HiddenWork {
  readonly jobs: number;
  readonly steps: number;
}

const hiddenWork = (board: Board, isHidden: IsHidden): HiddenWork => {
  const items = [
    ...board.unplanned,
    ...board.rows.flatMap((r) => [...r.behind, ...r.cells.flatMap((c) => c.items)]),
  ].filter(isHidden);
  return { jobs: new Set(items.map((i) => i.woNo)).size, steps: items.length };
};

export function PlanningWorkspace({
  weekOf,
  today,
  machines,
  schedule,
  unplanned,
  suggestions,
  crew,
  operators,
  showAllMachines,
  weeks = 1,
  layout = "calendar",
  refreshing,
  toolbar,
  whatIf = null,
  isHidden = nothingHidden,
  hiddenWhy = "waiting for stock on order",
  notice,
  focus = null,
  onMoveDay = null,
}: {
  readonly weekOf: string;
  readonly today: string;
  readonly machines: ReadonlyArray<Machine>;
  readonly schedule: MachineSchedule;
  readonly unplanned: ReadonlyArray<UnplannedOperation>;
  /** Suggested days for unplanned operations, offered in the drawer. */
  readonly suggestions: ReadonlyArray<PlanSuggestion>;
  readonly crew: ReadonlyArray<CrewAssignment>;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly showAllMachines: boolean;
  /** Weeks on the board: 1, or 2 for ten working days. */
  readonly weeks?: number;
  /** How the plan is laid out; the lanes show everything `schedule` holds. */
  readonly layout?: PlanningLayout;
  /** The schedule or the drawer is being fetched again. */
  readonly refreshing: boolean;
  /** Week navigation and view switches, shown on the board panel. */
  readonly toolbar: ReactNode;
  /**
   * What-if mode: drops become moves handed to `onMove` (the page works out the plan they
   * make) instead of being saved. Null when the board saves each drop.
   */
  readonly whatIf?: { readonly onMove: (move: PlanMove) => void } | null;
  /**
   * Which steps are left off the board and out of the drawer (their job waits for stock on
   * order, or they are not ready to run). Hours, load and run order still count them.
   */
  readonly isHidden?: IsHidden;
  /** Why they are left out, as the end of a sentence. */
  readonly hiddenWhy?: string;
  /** Says above the board what is left out, given how much that is. */
  readonly notice?: ((hidden: HiddenWork) => ReactNode) | undefined;
  /** A job to pick out, and the machine and day to scroll to (Open in Planning). */
  readonly focus?: PlanningFocus | null;
  /** Opens Move steps on a machine's day; null when the user may not, or in a what-if. */
  readonly onMoveDay?: ((line: string, day: string) => void) | null;
}) {
  const move = useAtomSet(moveOperationAtom, { mode: "promiseExit" });
  const unplan = useAtomSet(unplanOperationAtom, { mode: "promiseExit" });
  const plan = useAtomSet(planOperationAtom, { mode: "promiseExit" });
  const setCrew = useAtomSet(setMachineCrewAtom, { mode: "promiseExit" });
  const copyCrew = useAtomSet(copyWeekCrewAtom, { mode: "promiseExit" });
  const acceptSuggestions = useAtomSet(acceptPlanSuggestionsAtom, { mode: "promiseExit" });
  const [accepting, setAccepting] = useState(false);
  const { canCall } = useAccess();
  const canMove = whatIf ? canCall("planWhatIf") : canCall("moveOperation");
  const canCrew = canCall("setMachineCrew");

  const [pending, setPending] = useState<ReadonlyMap<number, Pending>>(new Map());
  const [crewBusy, setCrewBusy] = useState(false);
  const [dragged, setDragged] = useState<DragData | null>(null);
  // An empty drawer starts closed: its width is two days of the calendar.
  const [drawerOpen, setDrawerOpen] = useState(unplanned.length > 0);
  const [askedDay, setAskedDay] = useState<AskedDay | null>(null);
  const [askedFollowers, setAskedFollowers] = useState<AskedFollowers | null>(null);
  const lookupMoves = useAtomSet(lookupPlanMovesAtom, { mode: "promiseExit" });
  const saved = usePlanSaved();
  /** The job being put on hold: asks why. */
  const [holding, setHolding] = useState<PlanItem | null>(null);
  const releaseJob = useReleaseJob();
  const setCadReady = useSetCadReady();

  // The plan replaces a saved move once it shows it, not before: see `moveIsIn`.
  const drops = useRef(0);
  const lists = useRef({ schedule, unplanned });
  useEffect(() => {
    lists.current = { schedule, unplanned };
    setPending((prev) => {
      const left = [...prev].filter(([, p]) => !(p.settled && moveIsIn(p, lists.current)));
      return left.length === prev.size ? prev : new Map(left);
    });
  }, [schedule, unplanned]);

  // Open in Planning: scroll the step's card (else its day, else any card of the job) into view,
  // once for each job, machine and day asked for.
  const focusKey = focus === null ? null : `${focus.woNo}|${focus.machineCode}|${focus.day}`;
  const scrolledTo = useRef<string | null>(null);
  useEffect(() => {
    if (focusKey === null || scrolledTo.current === focusKey) return;
    const target =
      document.querySelector("[data-focused] [data-highlighted]") ??
      document.querySelector("[data-focused]") ??
      document.querySelector("[data-highlighted]");
    if (target === null) return;
    scrolledTo.current = focusKey;
    target.scrollIntoView({ block: "center", inline: "center" });
  });

  const byCode = useMemo(() => new Map(machines.map((m) => [m.code, m])), [machines]);
  const board = useMemo(
    () =>
      buildBoard({
        weekOf,
        today,
        machines,
        schedule,
        unplanned,
        pending,
        showAllMachines,
        weeks,
      }),
    [weekOf, today, machines, schedule, unplanned, pending, showAllMachines, weeks],
  );

  const lanes = useMemo(
    () => buildLanes({ today, machines, schedule, unplanned, pending, showAllMachines }),
    [today, machines, schedule, unplanned, pending, showAllMachines],
  );

  const shownUnplanned = useMemo(
    () => board.unplanned.filter((i) => !isHidden(i)),
    [board, isHidden],
  );

  const sensors = useCardSensors();

  /**
   * Show a move at once, send it, and undo it on screen if the server refuses. `request` may
   * answer null: the planner thought better of it, and the card goes back.
   */
  const send = async <A,>(
    next: PendingMove & { readonly item: PlanItem },
    request: () => Promise<Exit.Exit<A, unknown> | null>,
    success: string | ((plannedOn: string | null, reply: A) => void),
    /** The day the reply says the job is planned on, when it says. */
    landedOn?: (reply: A) => string | null | undefined,
  ) => {
    const id = next.operationId;
    drops.current += 1;
    const drop = drops.current;
    /** Changes this drop's entry, unless the card has been moved again. Null takes it off. */
    const update = (change: (entry: Pending) => Pending | null) =>
      setPending((prev) => {
        const entry = prev.get(id);
        if (entry?.drop !== drop) return prev;
        const map = new Map(prev);
        const changed = change(entry);
        if (changed === null) map.delete(id);
        else map.set(id, changed);
        return map;
      });
    setPending((prev) => new Map(prev).set(id, { ...next, settled: false, drop }));
    const exit = await request();
    // The server moves a job planned on a closed day on to the machine's next working day:
    // show the day it landed on until the plan does, not the day it was dropped on.
    const landed = exit && Exit.isSuccess(exit) && landedOn ? landedOn(exit.value) : undefined;
    const plannedOn = landed === undefined ? next.plannedOn : landed;
    if (exit && Exit.isSuccess(exit)) {
      update((entry) => {
        // Its place was in the day it was dropped on: on another day it goes last.
        const position = plannedOn === entry.plannedOn ? entry.position : undefined;
        const saved = { ...entry, plannedOn, position, settled: true };
        return moveIsIn(saved, lists.current) ? null : saved;
      });
      setTimeout(() => update(() => null), HOLD_MOVE_MS);
    } else {
      update(() => null);
    }
    if (exit === null) return;
    if (Exit.isSuccess(exit)) {
      if (typeof success === "string") toast.success(success);
      else success(plannedOn, exit.value);
    } else {
      toast.error("Couldn't move the job", { description: describeExit(exit) ?? undefined });
    }
  };

  const unplanItem = (item: PlanItem) =>
    whatIf
      ? whatIf.onMove({ operationId: item.operationId, plannedOn: null })
      : send(
          {
            operationId: item.operationId,
            machineCode: item.machineCode,
            plannedOn: null,
            position: undefined,
            item,
          },
          () =>
            unplan({
              payload: { operationId: item.operationId, was: placeOf(item) },
              reactivityKeys: [productionKey],
            }),
          `Job ${item.woNo} is back in the drawer`,
        );

  const toggleLock = async (item: PlanItem) => {
    if (item.plannedOn === null) return;
    if (whatIf) {
      toast.info("Locks are not part of a what-if", {
        description: "Save or discard the what-if first.",
      });
      return;
    }
    const exit = await plan({
      payload: {
        operationId: item.operationId,
        plannedOn: item.plannedOn as IsoDate,
        lock: !item.dateLocked,
        pushLater: false,
        was: placeOf(item),
      },
      reactivityKeys: [productionKey],
    });
    if (Exit.isSuccess(exit)) {
      toast.success(
        item.dateLocked ? `Job ${item.woNo}'s date unlocked` : `Job ${item.woNo}'s date locked`,
      );
    } else {
      toast.error("Couldn't change the lock", { description: describeExit(exit) ?? undefined });
    }
  };

  const changeCrew = async (
    machineCode: string,
    operatorCodes: ReadonlyArray<string>,
    was: ReadonlyArray<string>,
  ) => {
    setCrewBusy(true);
    const exit = await setCrew({
      payload: { weekOf: weekOf as IsoDate, machineCode, operatorCodes, was },
      reactivityKeys: [crewKey],
    });
    setCrewBusy(false);
    if (!Exit.isSuccess(exit)) {
      toast.error(`Couldn't change ${machineCode}'s crew`, {
        description: describeExit(exit) ?? undefined,
      });
    }
    return Exit.isSuccess(exit);
  };

  const copyLastWeek = async () => {
    // The drawer's button asks first when there is a crew to replace.
    setCrewBusy(true);
    const exit = await copyCrew({
      payload: { fromWeek: addDays(weekOf, -7) as IsoDate, toWeek: weekOf as IsoDate },
      reactivityKeys: [crewKey],
    });
    setCrewBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        exit.value.assignments.length === 0
          ? "Last week had no crew to copy"
          : `Copied ${exit.value.assignments.length} crew places from last week`,
      );
    } else {
      toast.error("Couldn't copy the crew", { description: describeExit(exit) ?? undefined });
    }
  };

  /** Plan operations on their suggested days. */
  const acceptSuggested = async (operationIds: ReadonlyArray<number>) => {
    const [first, ...rest] = operationIds;
    if (first === undefined) return;
    setAccepting(true);
    const exit = await acceptSuggestions({
      payload: { operationIds: [first, ...rest] },
      reactivityKeys: [productionKey],
    });
    setAccepting(false);
    if (Exit.isSuccess(exit)) {
      const n = exit.value.length;
      const jobs = new Set(exit.value.map((s) => s.woNo)).size;
      toast.success(
        n === 0
          ? "Nothing left to plan: the suggestions changed"
          : `Planned ${n} operation${n === 1 ? "" : "s"} of ${jobs} job${jobs === 1 ? "" : "s"} on suggested days`,
      );
    } else {
      toast.error("Couldn't plan the suggestions", {
        description: describeExit(exit) ?? undefined,
      });
    }
  };

  const onDragStart = (event: DragStartEvent) => {
    setDragged((event.active.data.current as DragData | undefined) ?? null);
  };

  const onDragEnd = (event: DragEndEvent) => {
    setDragged(null);
    // As it was picked up: moved by someone else in mid-air, the save says so.
    const drag = dragged ?? (event.active.data.current as DragData | undefined);
    const drop = event.over?.data.current as DropData | undefined;
    if (!drag || !drop) return;

    if (drag.kind === "operator") {
      if (!canCrew) return;
      const row =
        drop.kind === "crew" || drop.kind === "cell" || drop.kind === "lane" ? drop.row : null;
      if (row === null) return;
      const current = crew.filter((c) => c.machineCode === row).map((c) => c.operatorCode);
      if (current.includes(drag.code)) return;
      void changeCrew(row, [...current, drag.code], current);
      return;
    }

    if (!canMove) return;
    const item = drag.item;
    if (drop.kind === "drawer") {
      if (item.plannedOn !== null && canCall("unplanOperation")) void unplanItem(item);
      return;
    }
    if (drop.kind === "lane" || drop.kind === "lane-before") {
      const lane = lanes.lanes.find((l) => l.code === drop.row);
      if (!lane) return;
      const before = drop.kind === "lane-before" ? drop.operationId : null;
      if (before === item.operationId) return;
      askDay(item, lane, before);
      return;
    }
    if (drop.kind !== "cell" && drop.kind !== "before") return;
    if (drop.kind === "before" && drop.operationId === item.operationId) return;
    const row = board.rows.find((r) => r.code === drop.row);
    const cell = row?.cells.find((c) => c.day === drop.day);
    if (!row || !cell) return;
    if (cell.capacityHours <= 0) {
      toast.error(`${row.code} is closed on ${formatDate(cell.day)}`, {
        description: "Give the machine hours that day in Setup → Calendar to plan on it.",
      });
      return;
    }
    const others = cell.items.filter((i) => i.operationId !== item.operationId);
    const position =
      drop.kind === "before"
        ? Math.max(
            0,
            others.findIndex((i) => i.operationId === drop.operationId),
          )
        : undefined;
    planAt(item, row, cell.day, position, cell.items);
  };

  /**
   * Plans `item` on `row`'s line on `day`, at `position` in the day's run order (undefined:
   * last). `dayItems` is the day's run order now, to leave a card that hasn't moved alone.
   */
  const planAt = (
    item: PlanItem,
    row: Pick<BoardRow, "code" | "machines">,
    day: string,
    position: number | undefined,
    dayItems: ReadonlyArray<PlanItem>,
    /** From the day dialog, which has already said what moves with it. */
    told?: DayChoice,
  ) => {
    const check = checkDrop(item, row, byCode);
    if (!check.ok) {
      toast.error("Can't plan it there", { description: check.reason });
      return;
    }
    const sameCell = item.plannedOn === day && check.machineCode === item.machineCode;
    if (sameCell) {
      const index = dayItems.findIndex((i) => i.operationId === item.operationId);
      const others = dayItems.filter((i) => i.operationId !== item.operationId);
      if (index === (position ?? others.length)) return;
    }
    const target = byCode.get(check.machineCode);
    if (target && sheetMisfits(target, item.sheet).length > 0) {
      const misfits = sheetMisfits(target, item.sheet);
      const fitsOn = fittingAlternatives(target.code, item.operationCode, item.sheet, machines);
      toast.warning(`Job ${item.woNo}'s sheet doesn't fit ${target.code}`, {
        description:
          fitWarning({ machineCode: target.code, sheet: item.sheet, misfits, fitsOn }) ?? undefined,
      });
    }
    const machineChange = check.machineCode !== item.machineCode;
    if (whatIf) {
      whatIf.onMove({
        operationId: item.operationId,
        plannedOn: day as IsoDate,
        ...(machineChange ? { machineCode: check.machineCode } : {}),
        ...(position !== undefined ? { position } : {}),
      });
      return;
    }
    const payload = {
      operationId: item.operationId,
      plannedOn: day as IsoDate,
      ...(machineChange ? { machineCode: check.machineCode } : {}),
      ...(position !== undefined ? { position } : {}),
      ...(told?.bringLater ? { bringLater: true } : {}),
      was: placeOf(item),
    };
    let followed = told?.followed ?? [];
    /** The job's later steps a dropped card would push: said, and agreed to, before it is saved. */
    const agreed = async () => {
      const later = item.plannedOn === null || day > item.plannedOn;
      if (told || !later || !hasLaterSteps(item) || !canCall("previewPlanMoves")) return true;
      const preview = await lookupMoves({ payload: { moves: [payload] } });
      // Refused or no answer: the move itself says why.
      if (Exit.isFailure(preview)) return true;
      followed = preview.value.filter((s) => !s.asked);
      if (followed.length === 0) return true;
      return new Promise<boolean>((answer) =>
        setAskedFollowers({ item, machineCode: check.machineCode, day, followed, answer }),
      );
    };
    void send(
      {
        operationId: item.operationId,
        machineCode: check.machineCode,
        plannedOn: day,
        position,
        item,
      },
      async () => ((await agreed()) ? move({ payload, reactivityKeys: [productionKey] }) : null),
      (landed) => {
        const own: Shift = {
          operationId: item.operationId,
          woNo: item.woNo,
          seq: item.seq,
          machineCode: check.machineCode,
          from: item.plannedOn as IsoDate | null,
          fromPosition: item.sequenceOnDay === null ? null : Math.max(0, item.sequenceOnDay - 1),
          to: (landed ?? day) as IsoDate,
          jobDueOn: item.jobDueOn as IsoDate,
        };
        saved(`Job ${item.woNo} planned on ${check.machineCode}, ${formatDate(landed ?? day)}`, {
          followed,
          // Another machine gave the step its own speed and crew: a move back would not.
          undo: machineChange ? [] : [own, ...followed],
        });
      },
      (operations) => operations.find((o) => o.id === item.operationId)?.plannedOn,
    );
  };

  /**
   * Asks which day `item` goes on in `lane`: dropped in front of `before` (null: at the lane's
   * end), or from its menu (undefined: no place in the lane).
   */
  const askDay = (item: PlanItem, lane: Lane, before: number | null | undefined) => {
    const check = checkDrop(item, lane, byCode);
    if (!check.ok) {
      toast.error("Can't plan it there", { description: check.reason });
      return;
    }
    const suggested =
      before === undefined
        ? item.plannedOn !== null && item.plannedOn >= today
          ? item.plannedOn
          : today
        : laneDropDay(lane, item.operationId, before, today);
    setAskedDay({
      item,
      lane: lane.code,
      machineCode: check.machineCode,
      // A closed day is not suggested: the job would not stay on it.
      suggested: landsOn(lane.days, suggested) ?? suggested,
      days: lane.days,
      before,
    });
  };

  const confirmDay = (day: string, choice: DayChoice) => {
    const asked = askedDay;
    setAskedDay(null);
    if (!asked) return;
    const lane = lanes.lanes.find((l) => l.code === asked.lane);
    if (!lane) return;
    const dayItems = lane.items.filter((i) => i.plannedOn === day);
    // From the menu, a job kept on its day keeps its place.
    if (asked.before === undefined && asked.item.plannedOn === day) return;
    const position =
      asked.before === undefined
        ? undefined
        : lanePosition(lane, asked.item.operationId, asked.before, day);
    planAt(asked.item, lane, day, position, dayItems, choice);
  };

  /** First on its machine's day, or on today when its day has passed. */
  const runFirst = (item: PlanItem) => {
    const lane = lanes.lanes.find((l) => l.machines.some((m) => m.code === item.machineCode));
    if (!lane || item.plannedOn === null) return;
    const day = item.plannedOn < today ? today : item.plannedOn;
    const dayItems = lane.items.filter((i) => i.plannedOn === day);
    if (dayItems[0]?.operationId === item.operationId) {
      toast.info(`Job ${item.woNo} already runs first on ${lane.code}, ${formatDate(day)}`);
      return;
    }
    planAt(item, lane, day, 0, dayItems);
  };

  const pickDate = (item: PlanItem) => {
    const code = item.machineCode;
    const lane = lanes.lanes.find((l) => l.machines.some((m) => m.code === code));
    if (lane) askDay(item, lane, undefined);
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${describeDrag(active.data.current as DragData)}.`,
    onDragOver: ({ active, over }) =>
      over
        ? `${describeDrag(active.data.current as DragData)} is over ${describeDrop(over.data.current as DropData)}.`
        : `${describeDrag(active.data.current as DragData)} is not over a drop target.`,
    onDragEnd: ({ active, over }) =>
      over
        ? `${describeDrag(active.data.current as DragData)} dropped on ${describeDrop(over.data.current as DropData)}.`
        : `${describeDrag(active.data.current as DragData)} put back.`,
    onDragCancel: ({ active }) =>
      `Cancelled moving ${describeDrag(active.data.current as DragData)}.`,
  };

  const context: BoardContextValue = {
    focus,
    today,
    byCode,
    onUnplan: canCall("unplanOperation") ? (item) => void unplanItem(item) : null,
    onToggleLock: canCall("planOperation") ? (item) => void toggleLock(item) : null,
    onPickDate: canMove ? pickDate : null,
    onRunFirst: canMove ? runFirst : null,
    onMoveDay,
    canMove,
    crew,
    operators,
    crewBusy,
    isHidden,
    hiddenWhy,
    onHold:
      canCall("holdWorksOrder") && canCall("releaseWorksOrder")
        ? (item) => (item.hold ? void releaseJob(item.woNo) : setHolding(item))
        : null,
    onCadReady: canCall("setJobCadReady")
      ? (item) => void setCadReady(item.woNo, !item.cadReady)
      : null,
    onCrewChange: canCrew ? changeCrew : null,
  };

  return (
    <BoardContext.Provider value={context}>
      <DndContext
        sensors={sensors}
        collisionDetection={planningCollisions}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragged(null)}
        // The drawer is sticky: measure drop targets as the page scrolls, not once.
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        autoScroll={boardAutoScroll}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              "To pick up a card, press space or enter. Use the arrow keys to move it between days and machines, then press space or enter to drop it, or escape to cancel.",
          },
        }}
      >
        <div className="flex flex-col gap-4">
          <PlanningStats board={board} crew={crew} today={today} weeks={weeks} />
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
            <section
              aria-label="Planning board"
              // Busy from a drop until the server's fresh plan has replaced it.
              aria-busy={refreshing || pending.size > 0}
              className="bg-card text-card-foreground shadow-card min-w-0 flex-1 rounded-xl"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold tracking-[-0.01em]">
                    {layout === "lanes"
                      ? "Every machine's jobs, by day"
                      : layout === "hours"
                        ? `Hours planned and booked, week of ${formatDate(weekOf)}`
                        : weeks > 1
                          ? `${formatDate(weekOf)} – ${formatDate(addDays(weekOf, 7 * weeks - 1))}`
                          : `Week of ${formatDate(weekOf)}`}
                  </h2>
                  <p className="text-muted-foreground mt-0.5 text-xs">
                    {canMove && layout !== "hours"
                      ? layout === "lanes"
                        ? "Drag a job to another machine or place in the list, and pick the day it runs. "
                        : "Drag jobs between days and machines, onto a job to run before it, or back to the drawer. "
                      : ""}
                    {layout === "hours"
                      ? "Crew-hours: what each day's steps should take, done or not, against setup and running booked that day."
                      : "Hours are crew-hours against each machine's day."}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {toolbar}
                  {layout !== "hours" && (
                    <Button
                      variant={drawerOpen ? "secondary" : "outline"}
                      size="sm"
                      className="h-8"
                      aria-pressed={drawerOpen}
                      onClick={() => setDrawerOpen((open) => !open)}
                    >
                      {drawerOpen ? <PanelRightCloseIcon /> : <PanelRightOpenIcon />}
                      Drawer
                      <span className="text-muted-foreground tabular">{shownUnplanned.length}</span>
                    </Button>
                  )}
                </div>
              </div>
              {notice?.(hiddenWork(board, isHidden))}
              <div className="p-5 pt-3">
                {layout === "lanes" ? (
                  <LanesBoard lanes={lanes} />
                ) : layout === "hours" ? (
                  <HoursBoard board={board} />
                ) : (
                  <PlanningBoard board={board} />
                )}
                {layout !== "hours" && <Legend />}
              </div>
            </section>
            {drawerOpen && layout !== "hours" && (
              <PlanningDrawer
                unplanned={shownUnplanned}
                hiddenCount={board.unplanned.length - shownUnplanned.length}
                hiddenWhy={hiddenWhy}
                today={today}
                byCode={byCode}
                crew={crew}
                operators={operators}
                weekOf={weekOf}
                canMove={canMove}
                canCrew={canCrew}
                onCopyCrew={canCall("copyWeekCrew") ? copyLastWeek : null}
                crewBusy={crewBusy}
                suggestions={suggestions}
                onAcceptSuggestions={
                  canCall("acceptPlanSuggestions") && !whatIf ? acceptSuggested : null
                }
                accepting={accepting}
              />
            )}
          </div>
        </div>
        <DragOverlay dropAnimation={null}>
          {dragged?.kind === "op" && layout === "lanes" ? (
            <LaneCardBody
              item={dragged.item}
              today={today}
              showMachine
              className="w-72 rotate-1 shadow-lg"
            />
          ) : dragged?.kind === "op" ? (
            <BoardCard
              item={dragged.item}
              today={today}
              showMachine
              className="w-48 rotate-1 shadow-lg"
            />
          ) : dragged?.kind === "operator" ? (
            <span className="bg-card inline-flex items-center gap-2 rounded-md border px-2 py-1.5 text-xs font-medium shadow-lg">
              <OperatorBadge name={dragged.name} />
              {dragged.name}
            </span>
          ) : null}
        </DragOverlay>
      </DndContext>
      <DayDialog
        request={askedDay}
        // The step as the plan has it now: someone else may move it while the dialog is open.
        now={
          whatIf || askedDay === null
            ? askedDay?.item
            : (lanes.lanes
                .flatMap((l) => l.items)
                .concat(board.unplanned)
                .find((i) => i.operationId === askedDay.item.operationId) ?? null)
        }
        onRebase={(item) => setAskedDay((asked) => asked && { ...asked, item })}
        today={today}
        whatIf={whatIf !== null}
        onCancel={() => setAskedDay(null)}
        onConfirm={confirmDay}
      />
      <FollowersDialog
        asked={askedFollowers}
        onAnswer={(yes) => {
          askedFollowers?.answer(yes);
          setAskedFollowers(null);
        }}
      />
      <HoldJobDialog job={holding} onClose={() => setHolding(null)} />
    </BoardContext.Provider>
  );
}

/** A card dropped later than its job's later steps: which of them move too, before it is saved. */
function FollowersDialog({
  asked,
  onAnswer,
}: {
  readonly asked: AskedFollowers | null;
  readonly onAnswer: (yes: boolean) => void;
}) {
  const past = asked?.followed.filter(afterDue).length ?? 0;
  return (
    <Dialog open={asked !== null} onOpenChange={(open) => !open && onAnswer(false)}>
      <DialogContent className="sm:max-w-md">
        {asked && (
          <>
            <DialogHead
              title={
                <>
                  Move job {asked.item.woNo} to {asked.machineCode}, {formatDate(asked.day)}?
                </>
              }
            >
              Its later step{asked.followed.length === 1 ? " moves" : "s move"} too, to run after it
              {past > 0 ? ", and the job would finish after it is due" : ""}.
            </DialogHead>
            <ShiftList shifts={asked.followed} className="text-sm" />
            <DialogButtons
              onCancel={() => onAnswer(false)}
              cancel="Leave it where it was"
              save={<>Move {asked.followed.length === 1 ? "both" : "them all"}</>}
              onSave={() => onAnswer(true)}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const describeDrag = (drag: DragData | undefined) =>
  drag === undefined
    ? "the card"
    : drag.kind === "operator"
      ? `operator ${drag.name}`
      : `job ${drag.item.woNo} on ${drag.item.machineCode}`;

const describeDrop = (drop: DropData | undefined) => {
  if (drop === undefined) return "nothing";
  switch (drop.kind) {
    case "cell":
      return `${drop.row} on ${formatDate(drop.day)}`;
    case "before":
      return `${drop.row} on ${formatDate(drop.day)}, before another job`;
    case "lane":
      return `the end of ${drop.row}'s lane`;
    case "lane-before":
      return `${drop.row}'s lane, before another job`;
    case "drawer":
      return "the unscheduled drawer";
    case "crew":
      return `${drop.row}'s crew`;
  }
};

function PlanningStats({
  board,
  crew,
  today,
  weeks,
}: {
  readonly board: Board;
  readonly crew: ReadonlyArray<CrewAssignment>;
  readonly today: string;
  readonly weeks: number;
}) {
  const stats = useMemo(() => {
    let ops = 0;
    let done = 0;
    let planned = 0;
    let capacity = 0;
    let overloaded = 0;
    let crewNeeded = 0;
    let crewShort = 0;
    for (const row of board.rows) {
      for (const cell of row.cells) {
        ops += cell.items.length + cell.done.length;
        done += cell.done.length;
        planned += cell.plannedHours;
        if (!cell.catchUp) capacity += cell.capacityHours;
        if (cell.capacityHours > 0 && cell.plannedHours > cell.capacityHours) overloaded += 1;
      }
      if (row.cells.some((c) => c.items.length > 0)) {
        crewNeeded += row.crewNeeded;
        const onRow = crew.filter((c) => c.machineCode === row.code).length;
        if (onRow < row.crewNeeded) crewShort += 1;
      }
    }
    const late = board.unplanned.filter((i) => i.jobDueOn < today).length;
    return { ops, done, planned, capacity, overloaded, crewNeeded, crewShort, late };
  }, [board, crew, today]);
  const utilisation = stats.capacity > 0 ? stats.planned / stats.capacity : 0;
  const people = new Set(crew.map((c) => c.operatorCode)).size;

  return (
    <div className="bg-card shadow-card flex flex-wrap items-center gap-x-8 gap-y-1.5 rounded-xl px-5 py-2.5">
      <Figure
        label="Unscheduled"
        icon={InboxIcon}
        value={formatInteger(board.unplanned.length)}
        footer={
          <span className={stats.late > 0 ? "text-critical-ink font-medium" : undefined}>
            {stats.late > 0 ? `${stats.late} already past due` : "none past due"}
          </span>
        }
      />
      <Figure
        label={
          weeks > 1
            ? "Planned these two weeks"
            : board.weekOf === mondayOf(today)
              ? "Planned this week"
              : "Planned that week"
        }
        icon={ClockIcon}
        value={`${formatNumber(Math.round(stats.planned))}h`}
        footer={
          <span>
            {formatInteger(stats.ops)} operations
            {stats.done > 0 && `, ${formatInteger(stats.done)} done`} ·{" "}
            {formatInteger(stats.capacity)} normal machine hours
          </span>
        }
      />
      <Figure
        label="Utilisation"
        icon={GaugeIcon}
        value={formatPercent(utilisation)}
        footer={
          <span className={stats.overloaded > 0 ? "text-critical-ink font-medium" : undefined}>
            {stats.overloaded > 0
              ? `${stats.overloaded} machine-day${stats.overloaded === 1 ? "" : "s"} over capacity`
              : "no machine over capacity"}
          </span>
        }
      />
      <Figure
        label="Crew"
        icon={UsersIcon}
        value={formatInteger(people)}
        footer={
          <span className={stats.crewShort > 0 ? "text-critical-ink font-medium" : undefined}>
            {stats.crewShort > 0
              ? `${stats.crewShort} busy machine${stats.crewShort === 1 ? "" : "s"} short-handed`
              : "every busy machine crewed"}
          </span>
        }
      />
    </div>
  );
}

/** One figure on the line above the board: the board itself needs the height a tile would take. */
function Figure({
  label,
  icon: Icon,
  value,
  footer,
}: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly value: string;
  readonly footer: ReactNode;
}) {
  return (
    <div className="flex items-baseline gap-2 text-xs">
      <Icon className="text-muted-foreground size-3.5 self-center" aria-hidden />
      <span className="text-muted-foreground font-medium">{label}</span>
      <span className="text-sm font-semibold tabular">{value}</span>
      <span className="text-muted-foreground">{footer}</span>
    </div>
  );
}

function Legend() {
  return (
    <div className="text-muted-foreground mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
      <span className="flex items-center gap-1.5">
        <span className="bg-brand/70 h-3 w-[3px] rounded-full" /> Planned
      </span>
      <span className="flex items-center gap-1.5">
        <span className="bg-info h-3 w-[3px] rounded-full" /> Started
      </span>
      <span className="flex items-center gap-1.5">
        <span className="bg-critical h-3 w-[3px] rounded-full" /> Late, behind, or planned before
        its board, its outside work or its previous operation
      </span>
      <StepLine step={LEGEND_STEP} className="text-xs" />
      <span className="flex items-center gap-1.5">
        <span className="bg-muted/50 border-muted-foreground/60 h-3 w-5 rounded-sm border border-dashed" />
        Later step: waits for the one it names
      </span>
      <span className="flex items-center gap-1.5">
        <span className="bg-foreground/45 h-1 w-5 rounded-full" /> Load
        <span className="bg-warning ml-1 h-1 w-5 rounded-full" /> over 90%
        <span className="bg-critical ml-1 h-1 w-5 rounded-full" /> over capacity
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-5 rounded-sm border bg-[repeating-linear-gradient(135deg,var(--color-muted-foreground)_0_1px,transparent_1px_4px)] opacity-40" />
        Closed
      </span>
      <span className="flex items-center gap-1.5">
        <span className="bg-muted h-3 w-5 rounded-sm border" />
        Catch-up day: plan by hand; suggestions skip it
      </span>
    </div>
  );
}
