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

export type IsHidden = (item: PlanItem) => boolean;

/** Done to a step from its card's menu; null when the user may not. */
type StepAction = ((item: PlanItem) => void) | null;

export interface BoardContextValue {
  readonly focus: PlanningFocus | null;
  readonly today: string;
  readonly byCode: ReadonlyMap<string, Machine>;
  readonly onUnplan: StepAction;
  readonly onToggleLock: StepAction;
  readonly onPickDate: StepAction;
  readonly onRunFirst: StepAction;
  readonly onHold: StepAction;
  readonly onCadReady: StepAction;
  /** Null when the user can't move many, or in a what-if. */
  readonly onMoveDay: ((line: string, day: string) => void) | null;
  readonly canMove: boolean;
  readonly crew: ReadonlyArray<CrewAssignment>;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly crewBusy: boolean;
  /**
   * Left off the board: its job waits for stock on order, or it is not ready to run. It stays in
   * the plan's hours and run order; each cell says how many it leaves out.
   */
  readonly isHidden: IsHidden;
  /** Why they are left off: "waiting for stock on order". */
  readonly hiddenWhy: string;
  /**
   * `was` is the crew it was picked from, to notice one somebody else has changed. Null when the
   * user can't change a crew.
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

export const useDragged = () => useDndContext().active?.data.current as DragData | undefined;

export const useRefused = (line: Pick<BoardRow, "code" | "machines">): boolean => {
  const { byCode } = useBoard();
  const dragged = useDragged();
  return dragged?.kind === "op" && !checkDrop(dragged.item, line, byCode).ok;
};

export const hours = (value: number) => formatNumber(Math.round(value * 10) / 10);
