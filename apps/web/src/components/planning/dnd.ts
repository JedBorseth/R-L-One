import {
  type ClientRect,
  type CollisionDetection,
  type DroppableContainer,
  type KeyboardCoordinateGetter,
  pointerWithin,
  rectIntersection,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { columnUnder } from "@/components/trips/column-under";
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
 * The part of each target that shows. A lane or day scrolled out of the board's sideways strip,
 * or a card out of its lane's own list, is still measured at full size, under the drawer or past
 * the board's edge: it must not catch a card the person is holding over something else, nor start
 * the strip scrolling.
 */
export const shownRects = (
  rects: ReadonlyMap<UniqueIdentifier, ClientRect>,
  containers: ReadonlyArray<DroppableContainer>,
) => {
  const boxes = new Map<Element, DOMRect>();
  const boxOf = (el: Element) => {
    const known = boxes.get(el);
    if (known) return known;
    const box = el.getBoundingClientRect();
    boxes.set(el, box);
    return box;
  };
  const shown = new Map<UniqueIdentifier, ClientRect>();
  for (const container of containers) {
    const rect = rects.get(container.id);
    if (!rect) continue;
    let { left, right, top, bottom } = rect;
    const scrollers = "[data-scroll-x], [data-scroll-y]";
    let scroller = container.node.current?.closest(scrollers);
    while (scroller) {
      const clip = boxOf(scroller);
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
      scroller = scroller.parentElement?.closest(scrollers);
    }
    if (right <= left || bottom <= top) continue;
    shown.set(container.id, {
      left,
      right,
      top,
      bottom,
      width: right - left,
      height: bottom - top,
    });
  }
  return shown;
};

type Box = Pick<ClientRect, "left" | "right" | "top" | "bottom">;

/**
 * The lane a card is held below, on the board itself: lanes end at different heights, and below
 * a short one there is nothing to be over, so the board would stop sliding. Beside the board (the
 * drawer) or under it, none.
 */
export const laneUnder = <L extends { readonly box: Box }>(
  point: { readonly x: number; readonly y: number },
  strip: Box,
  lanes: ReadonlyArray<L>,
): L | undefined =>
  point.x < strip.left || point.x > strip.right || point.y > strip.bottom
    ? undefined
    : columnUnder(point, lanes);

/**
 * Pointer first (what is under the cursor), the dragged card's box for the keyboard; only
 * targets that accept what is dragged and show on screen, and a card in a cell before the
 * cell itself. Below a short lane, that lane.
 */
export const planningCollisions: CollisionDetection = (args) => {
  const dragKind = (args.active.data.current as DragData | undefined)?.kind;
  const accepted = args.droppableContainers.filter((c) =>
    accepts(dragKind, (c.data.current as DropData | undefined)?.kind),
  );
  const droppableRects = shownRects(args.droppableRects, accepted);
  const droppableContainers = accepted.filter((c) => droppableRects.has(c.id));
  const scoped = { ...args, droppableContainers, droppableRects };
  const kindOf = (id: string | number) =>
    (droppableContainers.find((c) => c.id === id)?.data.current as DropData | undefined)?.kind;
  const pointer = args.pointerCoordinates;
  const hits = pointer ? pointerWithin(scoped) : [];
  if (pointer && hits.length === 0) {
    const lanes = droppableContainers.filter((c) => kindOf(c.id) === "lane");
    const strip = lanes[0]?.node.current?.closest("[data-scroll-x]")?.getBoundingClientRect();
    const under =
      strip &&
      laneUnder(
        pointer,
        strip,
        lanes.flatMap((c) => {
          const box = droppableRects.get(c.id);
          return box ? [{ id: c.id, box }] : [];
        }),
      );
    if (under) return [{ id: under.id }];
  }
  const found = hits.length > 0 ? hits : rectIntersection(scoped);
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
