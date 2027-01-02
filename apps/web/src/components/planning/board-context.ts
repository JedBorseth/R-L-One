import { useDndContext } from "@dnd-kit/core";
import type { CrewAssignment, Machine, ReferenceCode } from "@rl-one/domain";
import { createContext, useContext } from "react";
import { formatNumber } from "@/lib/format";
import type { DragData } from "./dnd";
import { type BoardRow, checkDrop, type PlanItem } from "./model";

/** A job picked out from its page (Open in Planning), and the step's machine and day. */
export interface PlanningFocus {
  readonly woNo: number;
  readonly machineCode: string | null;
  readonly day: string | null;
}

/** Whether a step is left off the board and out of the drawer. */
export type IsHidden = (item: PlanItem) => boolean;

/** Done to a step from its card's menu; null when the user may not. */
type StepAction = ((item: PlanItem) => void) | null;

/** What every cell and card on the board needs, without threading props through each. */
export interface BoardContextValue {
  readonly focus: PlanningFocus | null;
  readonly today: string;
  readonly byCode: ReadonlyMap<string, Machine>;
  readonly onUnplan: StepAction;
  readonly onToggleLock: StepAction;
  /** Asks for a day to plan the operation on. */
  readonly onPickDate: StepAction;
  /** Puts a planned step first on its machine's day. */
  readonly onRunFirst: StepAction;
  /** Asks why a job is held, or releases one that is. */
  readonly onHold: StepAction;
  /** Marks the job's CAD ready, or not. */
  readonly onCadReady: StepAction;
  /** Opens Move steps on a machine's day; null when the user can't move many, or in a what-if. */
  readonly onMoveDay: ((line: string, day: string) => void) | null;
  /** The user can drag operations to plan them (`moveOperation`). */
  readonly canMove: boolean;
  /** This week's crew. */
  readonly crew: ReadonlyArray<CrewAssignment>;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly crewBusy: boolean;
  /**
   * Whether a step's card is left off the board (its job waits for stock on order, or the step
   * is not ready to run). It stays in the plan's hours and run order; each cell says how many
   * it leaves out.
   */
  readonly isHidden: IsHidden;
  /** Why they are left off: "waiting for stock on order". */
  readonly hiddenWhy: string;
  /**
   * Resolves true once saved; `was` is the crew it was picked from, to notice one somebody else
   * has changed. Null when the user can't change a crew (`setMachineCrew`).
   */
  readonly onCrewChange:
    | ((
        machineCode: string,
        operatorCodes: ReadonlyArray<string>,
        was: ReadonlyArray<string>,
      ) => Promise<boolean>)
    | null;
}

export const BoardContext = createContext<BoardContextValue | null>(null);

export const useBoard = () => {
  const value = useContext(BoardContext);
  if (!value) throw new Error("BoardContext is missing");
  return value;
};

/** What is being dragged, if anything. */
export const useDragged = () => useDndContext().active?.data.current as DragData | undefined;

/** Whether the step being dragged can't be planned on a line. */
export const useRefused = (line: Pick<BoardRow, "code" | "machines">): boolean => {
  const { byCode } = useBoard();
  const dragged = useDragged();
  return dragged?.kind === "op" && !checkDrop(dragged.item, line, byCode).ok;
};

export const hours = (value: number) => formatNumber(Math.round(value * 10) / 10);
