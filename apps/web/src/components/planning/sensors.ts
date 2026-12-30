import { KeyboardSensor, MouseSensor, TouchSensor, useSensor, useSensors } from "@dnd-kit/core";
import { planningKeyboardCoordinates } from "./dnd";

/**
 * How cards are picked up on Planning and the delivery board: with a mouse at once, with a finger
 * by holding the card for a moment, so that a swipe that starts on a card scrolls the board. No
 * `PointerSensor`: it would take a finger's first few pixels as a drag.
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
