import { useAtomRefresh } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { useEffect, useEffectEvent, useState } from "react";
import { scanBuffer } from "@/lib/scan";

/** Refetches a query every `ms` while the page is visible, and at once when it comes back. */
export function usePolling(atom: Atom.Atom<unknown>, ms: number) {
  const refresh = useAtomRefresh(atom);
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refresh, ms]);
}

/** The last good value of a query and when it was fetched, kept through a failed refetch. */
export const lastKnown = <A, E>(
  result: AsyncResult.AsyncResult<A, E>,
): { readonly value: A; readonly fetchedAt: number } | null => {
  if (AsyncResult.isSuccess(result)) return { value: result.value, fetchedAt: result.timestamp };
  if (AsyncResult.isFailure(result) && result.previousSuccess._tag === "Some") {
    const previous = result.previousSuccess.value;
    return { value: previous.value, fetchedAt: previous.timestamp };
  }
  return null;
};

/**
 * Seconds on a running timer, counted on from what the server said when it was fetched. Only
 * the difference between two readings of this device's clock is used, so a tablet set to the
 * wrong time still shows the right one.
 */
export const secondsNow = (elapsedSeconds: number, fetchedAt: number) =>
  Math.max(0, elapsedSeconds + (Date.now() - fetchedAt) / 1000);

/** `secondsNow`, re-rendered every second. */
export function useSeconds(elapsedSeconds: number, fetchedAt: number): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return secondsNow(elapsedSeconds, fetchedAt);
}

/** 3725 seconds as "1:02:05"; under an hour "02:05". */
export const formatClock = (seconds: number) => {
  const total = Math.floor(seconds);
  const pad = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(total / 3600);
  const rest = `${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`;
  return h > 0 ? `${h}:${rest}` : rest;
};

/**
 * Keeps the tablet's screen on while this is open, so the clock can be read without touching
 * it. The browser drops the lock whenever the page is hidden, so it is taken again on return.
 * Where wake locks are missing or refused (low battery) the device's own timeout applies.
 */
export function useScreenAwake() {
  useEffect(() => {
    if (!("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let closed = false;
    const take = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock.request("screen").then(
        (taken) => {
          if (closed) void taken.release();
          else lock = taken;
        },
        () => {},
      );
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", take);
      void lock?.release();
    };
  }, []);
}

const isTextField = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));

/**
 * Calls `onScan` with what a keyboard barcode scanner types, wherever the focus is, unless it
 * is in a text field. The scanner's Enter is swallowed, so a scan never presses the button
 * that happens to have the focus.
 */
export function useScanner(onScan: (text: string) => void) {
  const handle = useEffectEvent(onScan);
  useEffect(() => {
    const feed = scanBuffer();
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextField(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      const scanned = feed(event.key, event.timeStamp);
      if (scanned === null) return;
      event.preventDefault();
      event.stopPropagation();
      handle(scanned);
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, []);
}
