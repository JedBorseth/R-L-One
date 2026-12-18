import {
  type CollisionDetection,
  type KeyboardCoordinateGetter,
  pointerWithin,
  rectIntersection,
} from "@dnd-kit/core";
import type { PlanItem } from "./model";

/** What is being dragged. */
export type DragData =
  | { readonly kind: "op"; readonly item: PlanItem }
  | { readonly kind: "operator"; readonly code: string; readonly name: string };

/** Where it can land. */
export type DropData =
  /** A machine (row) and day: last in the day's run order. */
  | { readonly kind: "cell"; readonly row: string; readonly day: string }
  /** In front of an operation already in a cell. */
  | {
      readonly kind: "before";
      readonly row: string;
      readonly day: string;
      readonly operationId: number;
    }
  /** A lane on the lanes board: its end. A date is asked for. */
  | { readonly kind: "lane"; readonly row: string }
  /** In front of a card in a lane. A date is asked for. */
  | { readonly kind: "lane-before"; readonly row: string; readonly operationId: number }
  /** The drawer: take the operation off the plan. */
  | { readonly kind: "drawer" }
  /** A machine's crew for the week. */
  | { readonly kind: "crew"; readonly row: string };

const accepts = (drag: DragData["kind"] | undefined, drop: DropData["kind"] | undefined) => {
  if (drag === "op") {
    return (
      drop === "cell" ||
      drop === "before" ||
      drop === "lane" ||
      drop === "lane-before" ||
      drop === "drawer"
    );
  }
  if (drag === "operator") return drop === "crew" || drop === "cell" || drop === "lane";
  return false;
};

const rank = (drop: DropData["kind"] | undefined) =>
  drop === "before" || drop === "lane-before" ? 0 : 1;

/**
 * Pointer first (what is under the cursor), the dragged card's box for the keyboard; only
 * targets that accept what is dragged, and a card in a cell before the cell itself.
 */
export const planningCollisions: CollisionDetection = (args) => {
  const dragKind = (args.active.data.current as DragData | undefined)?.kind;
  const droppableContainers = args.droppableContainers.filter((c) =>
    accepts(dragKind, (c.data.current as DropData | undefined)?.kind),
  );
  const scoped = { ...args, droppableContainers };
  const hits = args.pointerCoordinates ? pointerWithin(scoped) : [];
  const found = hits.length > 0 ? hits : rectIntersection(scoped);
  const kindOf = (id: string | number) =>
    (droppableContainers.find((c) => c.id === id)?.data.current as DropData | undefined)?.kind;
  return [...found].sort((a, b) => rank(kindOf(a.id)) - rank(kindOf(b.id)));
};

/** Arrow keys move a picked-up card about one cell at a time. */
export const planningKeyboardCoordinates: KeyboardCoordinateGetter = (
  event,
  { currentCoordinates },
) => {
  const step = { x: 150, y: 72 };
  switch (event.code) {
    case "ArrowRight":
      return { ...currentCoordinates, x: currentCoordinates.x + step.x };
    case "ArrowLeft":
      return { ...currentCoordinates, x: currentCoordinates.x - step.x };
    case "ArrowDown":
      return { ...currentCoordinates, y: currentCoordinates.y + step.y };
    case "ArrowUp":
      return { ...currentCoordinates, y: currentCoordinates.y - step.y };
    default:
      return undefined;
  }
};
