import { RegistryContext } from "@effect/atom-react";
import type { ProductionTimer } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { useContext, useEffect, useEffectEvent, useState } from "react";
import { type CatchUpOptions, keepCaughtUp } from "@/lib/catch-up";
import { scanBuffer } from "@/lib/scan";

/**
 * For a screen left open all day: keeps `atom` right where live updates alone would leave it
 * out of date (docs/live-updates.md).
 */
export function useCatchUp<A, E>(
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
  { while: canChange, tellOffline }: CatchUpOptions<A> = {},
) {
  const registry = useContext(RegistryContext);
  useEffect(
    () => keepCaughtUp(registry, atom, { while: canChange, tellOffline }),
    [registry, atom, canChange, tellOffline],
  );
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

type TimerClock = Pick<
  ProductionTimer,
  "startedAt" | "stoppedAt" | "elapsedSeconds" | "pausedSeconds" | "pausedAt"
>;

/**
 * A timer's clock now, counted on from what the server said: `seconds` it has counted (less
 * its pauses), and `pausedFor`, the seconds of the pause going on (0 when it is not paused).
 * A paused or stopped timer's clock stands still.
 */
export const timerClock = (timer: TimerClock, fetchedAt: number) => {
  const since = Math.max(0, (Date.now() - fetchedAt) / 1000);
  if (timer.stoppedAt !== null) return { seconds: timer.elapsedSeconds, pausedFor: 0 };
  if (timer.pausedAt === null) return { seconds: timer.elapsedSeconds + since, pausedFor: 0 };
  // The server's clock when it answered: the start plus all the time since, paused or not.
  const read = timer.startedAt.getTime() / 1000 + timer.elapsedSeconds + timer.pausedSeconds;
  return {
    seconds: timer.elapsedSeconds,
    pausedFor: Math.max(0, read - timer.pausedAt.getTime() / 1000 + since),
  };
};

/** The server's time now, by a timer read at `fetchedAt`: when a button was pressed. */
export const serverNow = (timer: TimerClock, fetchedAt: number) =>
  new Date(
    timer.startedAt.getTime() +
      (timer.elapsedSeconds + timer.pausedSeconds) * 1000 +
      Math.max(0, Date.now() - fetchedAt),
  );

/** `timerClock`, re-rendered every second. */
export function useTimerClock(timer: TimerClock, fetchedAt: number) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return timerClock(timer, fetchedAt);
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
