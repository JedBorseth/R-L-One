import {
  type AutoScrollOptions,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  TraversalOrder,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { planningKeyboardCoordinates } from "./dnd";

/**
 * With a mouse at once, with a finger by holding the card for a moment, so that a swipe that starts
 * on a card scrolls the board. No `PointerSensor`: it would take a finger's first few pixels as a
 * drag.
 */
export const useCardSensors = () =>
  useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: planningKeyboardCoordinates }),
  );

/**
 * On whatever `useCardSensors` drags: a swipe scrolls, and holding a finger down neither selects
 * the card's text nor opens the browser's own menu.
 */
export const grabCard =
  "cursor-grab touch-manipulation select-none [-webkit-touch-callout:none] active:cursor-grabbing";

/**
 * Only near the very edge: a card carried in from the drawer crosses the board's right edge and
 * should not drag the week sideways on its way. The board before the page around it: dnd-kit's own
 * order, the page first, scrolled away the board the card was going to.
 */
export const boardAutoScroll: AutoScrollOptions = {
  threshold: { x: 0.04, y: 0.1 },
  order: TraversalOrder.ReversedTreeOrder,
};
