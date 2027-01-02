import { useEffect } from "react";
import { hearScans } from "@/lib/scans";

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

/**
 * Marks the page a touch screen while the component is on it: its dialogs open outside it. A scan is
 * never typed into a number there, and no button is pressed by a key nobody meant (`lib/scans.ts`).
 */
export function useTouchScreen() {
  useEffect(() => {
    open += 1;
    document.documentElement.setAttribute(MARK, "");
    const stop = hearScans();
    return () => {
      stop();
      open -= 1;
      if (open === 0) document.documentElement.removeAttribute(MARK);
    };
  }, []);
}

export const isTouchScreen = () => document.documentElement.hasAttribute(MARK);

/**
 * Where a dialog on a touch screen opens: at the box scans go into, else at the window itself. Not in
 * a box: on a phone the keyboard would cover what there is to press. Nor at a button, which a
 * scanner's Enter would press.
 */
export const openOnTouchScreen = (content: HTMLElement) =>
  (content.querySelector<HTMLElement>(SCAN_TARGET) ?? content).focus();
