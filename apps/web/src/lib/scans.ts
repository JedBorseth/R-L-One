import { useEffect, useEffectEvent, useRef, useState } from "react";
import { toast } from "sonner";
import { BOX_GAP_MS, isScanInBox, scanBurst } from "@/lib/scan";
import { isTouchScreen, SCAN_TARGET } from "@/lib/touch-screen";

/**
 * Scans, taken for what they are and not for where the cursor is (docs/ui.md, "Scans"). One listener
 * hears every key on a touch screen, and wherever a screen says what it does with a scan
 * (`useTakesScans`). It tells a scan from typing by its timing, puts the box it was typed in back as
 * it was, and hands it on.
 */

/**
 * What the cursor was in: a box for words, which keeps a scan nobody takes; one for a number or a
 * date, which a scan never is; the box scans go into; a list that is typed ahead in; or none.
 */
type Place = "words" | "count" | "scans" | "list" | "none";

/**
 * What a screen does with `code`, or null when it is nothing it knows. Scanned into a box for words
 * (a packing slip's number, a note), take only what can't have been meant for it.
 *
 * What it gives back does it, and returns what it did in a few words ("Going to A1"), which are shown
 * when the code was scanned into a box for a number: the cursor is there, not where it changed. It
 * returns nothing when the screen says it by itself.
 */
type TakesScan = (code: string, into: Place) => (() => unknown) | null;

interface Taker {
  readonly takes: TakesScan;
  /** The dialog it is in, or null for the page under them all. */
  readonly within: Element | null;
}
const takers: Array<Taker> = [];

const OPEN_DIALOGS = ["dialog-content", "sheet-content", "alert-dialog-content"]
  .map((slot) => `[data-slot="${slot}"][data-state="open"]`)
  .join(",");
const topDialog = () => [...document.querySelectorAll(OPEN_DIALOGS)].at(-1) ?? null;

/** The screens that take scans now, newest first: those in the dialog on top, or else the page's. */
const listening = () => {
  const top = topDialog();
  return takers
    .filter(
      (t) => (t.within?.matches(OPEN_DIALOGS) && t.within.isConnected ? t.within : null) === top,
    )
    .reverse();
};

/** Ticks and buttons are inputs too, with nothing typed in them. */
const NOT_TYPED = ["checkbox", "radio", "button", "submit", "reset", "file", "range", "color"];
const NUMBER_MODES = ["decimal", "numeric", "none"];

const placeOf = (at: EventTarget | null): Place => {
  if (!(at instanceof HTMLElement)) return "none";
  if (at.matches(SCAN_TARGET)) return "scans";
  if (at instanceof HTMLTextAreaElement || at.isContentEditable) return "words";
  if (at instanceof HTMLInputElement) {
    if (NOT_TYPED.includes(at.type)) return "none";
    const counts =
      NUMBER_MODES.includes(at.inputMode) ||
      !["text", "search", "email", "tel", "url", "password"].includes(at.type) ||
      // The one box drawn inside another is a date's.
      at.parentElement?.closest('[data-slot="input"]') != null;
    return counts ? "count" : "words";
  }
  return at.matches('select, [role="combobox"]') ? "list" : "none";
};

/** In a box for a date, which takes a month's name, and not one for a number. */
const isDateBox = (at: EventTarget | null) =>
  at instanceof HTMLInputElement &&
  (/^(?:date|time|datetime-local|month|week)$/.test(at.type) ||
    at.parentElement?.closest('[data-slot="input"]') != null);

const stop = (event: Event) => {
  event.preventDefault();
  event.stopPropagation();
};

/** The box a burst began in, as it was before its first key. */
interface Before {
  readonly box: HTMLInputElement | HTMLTextAreaElement;
  readonly value: string;
  /** What was marked in it, or where its cursor was; null in a box that doesn't say. */
  readonly start: number | null;
  readonly end: number | null;
}
const putBack = ({ box, value, start, end }: Before) => {
  if (!box.isConnected) return;
  if (box.value !== value) {
    // Past React's own setter, so the screen is told as when it is typed.
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), "value")?.set?.call(box, value);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }
  // The screen has drawn the box again by now. A number that was marked is typed over next.
  if (start !== null && document.activeElement === box) box.setSelectionRange(start, end);
};

/** Listens until what it gives back is called. */
const hear = (page: Window): (() => void) => {
  const burst = scanBurst();
  let before: Before | null = null;
  /**
   * The button with the focus was gone to by key: Tab, an arrow, or Enter in the box before it. One
   * only pressed before, or that a screen put the focus on, is pressed by no key.
   */
  let byKey = false;
  /** Typed ahead in a list, until it is known not to be a scan. */
  let ahead: ReadonlyArray<{ readonly to: EventTarget; readonly key: string }> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const typeAhead = () => {
    clearTimeout(timer);
    const keys = ahead;
    ahead = [];
    for (const { to, key } of keys) {
      to.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    }
  };

  /** Whether the scan is dealt with, and its Enter goes no further. */
  const taken = (code: string, place: Place) => {
    const screens = listening();
    let act: (() => unknown) | null = null;
    for (const screen of screens) {
      act = screen.takes(code, place);
      if (act !== null) break;
    }
    const typed = place === "words" || place === "scans";
    if (act === null && (typed || (screens.length === 0 && !isTouchScreen()))) return false;
    if (before !== null) putBack(before);
    if (act !== null) {
      const did = act();
      if (place === "count" && typeof did === "string") toast.info(did, { id: "scan-used" });
    } else if (place === "count") {
      toast.info("That was a scan, not a count", {
        id: "scan-not-count",
        description: "The box is as it was.",
      });
    } else {
      toast.info(`${code} was scanned, and not used`, {
        id: "scan-not-used",
        ...(topDialog() !== null && { description: "Finish or close this window first." }),
      });
    }
    return true;
  };

  const onKeyDown = (event: KeyboardEvent) => {
    // Autofill fires key presses that have no key. The ones not from a person are `typeAhead`'s.
    if (!event.isTrusted || event.isComposing || !event.key) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return burst.reset();
    const at = event.target;
    const place = placeOf(at);
    const { key } = event;
    // Held down, a key comes as fast as a scan.
    if (event.repeat) burst.reset();
    else {
      const { began, scan } = burst.key(key, event.timeStamp);
      if (began) {
        const box = at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement ? at : null;
        before = box && {
          box,
          value: box.value,
          start: box.selectionStart,
          end: box.selectionEnd,
        };
      }
      const boxed = place !== "none" && place !== "list";
      if (scan !== null && (!boxed || isScanInBox(scan, place === "count" && !isDateBox(at)))) {
        byKey = false;
        if (taken(scan.code, place)) {
          ahead = [];
          clearTimeout(timer);
          return stop(event);
        }
      }
    }
    if (key === "Tab" || key.startsWith("Arrow")) byKey = true;
    if (place !== "none" && place !== "list") {
      if (key === "Enter") byKey = true;
      return;
    }
    if (isTouchScreen()) {
      // No key does anything by itself here, unless somebody is going about by keyboard: what comes
      // is a scanner's, or a stray one.
      if (key === "Enter" || key === " " ? !byKey : key.length === 1) stop(event);
      return;
    }
    if (place !== "list" || at === null || key.length !== 1 || listening().length === 0) {
      return typeAhead();
    }
    stop(event);
    ahead = [...ahead, { to: at, key }];
    clearTimeout(timer);
    timer = setTimeout(typeAhead, BOX_GAP_MS);
  };
  const onPointerDown = () => {
    byKey = false;
  };
  page.addEventListener("keydown", onKeyDown, true);
  page.addEventListener("pointerdown", onPointerDown, true);
  return () => {
    clearTimeout(timer);
    page.removeEventListener("keydown", onKeyDown, true);
    page.removeEventListener("pointerdown", onPointerDown, true);
  };
};

let wanted = 0;
let stopHearing = () => {};
/** Listens while anything on the page needs it. */
export const hearScans = (): (() => void) => {
  if (wanted === 0) stopHearing = hear(window);
  wanted += 1;
  return () => {
    wanted -= 1;
    if (wanted === 0) stopHearing();
  };
};

/**
 * Takes what is scanned while the component is on the page, wherever the cursor is. In a dialog it hears nothing scanned under it, and behind one it hears nothing. Scans come
 * faster than saves: put what has to wait in a `useScanQueue`.
 */
export function useTakesScans(takes: TakesScan) {
  const now = useEffectEvent(takes);
  useEffect(() => {
    const taker: Taker = { takes: (code, into) => now(code, into), within: topDialog() };
    takers.push(taker);
    const done = hearScans();
    return () => {
      takers.splice(takers.indexOf(taker), 1);
      done();
    };
  }, []);
}

/** One scan after another: each waits until `take` is done with the last, and while `busy`. */
export function useScanQueue({
  take,
  busy = false,
}: {
  readonly take: (code: string) => unknown;
  readonly busy?: boolean;
}) {
  const [codes, setCodes] = useState<ReadonlyArray<string>>([]);
  const taking = useRef(false);
  const [first] = codes;
  const takeFirst = useEffectEvent(async (code: string) => {
    taking.current = true;
    try {
      await take(code);
    } finally {
      taking.current = false;
      setCodes(([, ...rest]) => rest);
    }
  });
  // `codes` is a new list whenever one was added or is done.
  useEffect(() => {
    if (!busy && !taking.current && first !== undefined) void takeFirst(first);
  }, [busy, first, codes]);
  return {
    add: (code: string) => setCodes((now) => [...now, code]),
    /** Those whose turn has not come. */
    waiting: busy && !taking.current ? codes : codes.slice(1),
  };
}
