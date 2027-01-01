import { useEffect } from "react";

/**
 * The screens used with a finger or a scanner: the shop floor's tablet, the forklift's, the driver's
 * phone and the stocktake count (docs/ui.md, "Screens for a finger or a scanner"). Each says so with
 * `useTouchScreen`, and the rules every form and dialog has (`lib/long-form.ts`) ask here where they
 * differ on one.
 */

/** Spread on the box a screen's scans go into. Enter in it is the scan's own, and no save holds it. */
export const scanTarget = { "data-scan-target": "" } as const;
/** The same box, to find it by. */
export const SCAN_TARGET = "[data-scan-target]";

const MARK = "data-touch-screen";
let open = 0;

/** Marks the page a touch screen while the component is on it: its dialogs open outside it. */
export function useTouchScreen() {
  useEffect(() => {
    open += 1;
    document.documentElement.setAttribute(MARK, "");
    return () => {
      open -= 1;
      if (open === 0) document.documentElement.removeAttribute(MARK);
    };
  }, []);
}

export const isTouchScreen = () => document.documentElement.hasAttribute(MARK);

/**
 * Where a dialog on a touch screen opens: at the box scans go into. Else never in a box: on a phone
 * the keyboard would cover what there is to press, and a job sheet scanned would be typed there. One
 * with boxes (`typing`) then has no focus but its own; one of buttons only starts at its main one.
 */
export const openOnTouchScreen = (
  content: HTMLElement,
  typing: boolean,
  buttons: ReadonlyArray<HTMLElement>,
) => {
  const main = buttons.find((b) => b.dataset.variant === "default") ?? buttons[0];
  const to = content.querySelector<HTMLElement>(SCAN_TARGET) ?? (typing ? content : main);
  (to ?? content).focus();
};
