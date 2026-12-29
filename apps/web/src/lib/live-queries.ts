/**
 * Keeps what is on screen up to date when somebody else changes something.
 *
 * Every mounted query registers here (`rpc-client.ts`). When the change feed
 * (`live-updates.ts`) says the database changed, each is fetched again: soon, but not more
 * often than it can bear, and never while the tab is hidden or a form on the page would lose
 * what someone has typed (`useHoldLiveUpdates`).
 */
export interface LiveQuery {
  /** Set while the query has changes to catch up on. */
  due: boolean;
  /** The earliest time it may be fetched again; `Infinity` while it is being fetched. */
  readonly readyAt: () => number;
  readonly refresh: () => void;
}

/** Changes come in bursts; wait this long for the rest of one. */
const SETTLE_MS = 200;
/** Spreads every open screen's refetch over this long, so they don't all ask at once. */
const SPREAD_MS = 400;

let changedAt = 0;
const mounted = new Set<LiveQuery>();
const holds = new Set<object>();
let timer: { readonly id: ReturnType<typeof setTimeout>; readonly at: number } | undefined;

const held = () =>
  holds.size > 0 || (typeof document !== "undefined" && document.visibilityState === "hidden");

const runIn = (ms: number) => {
  const at = Date.now() + ms;
  if (timer !== undefined) {
    if (timer.at <= at) return;
    clearTimeout(timer.id);
  }
  timer = { id: setTimeout(run, ms), at };
};

function run() {
  timer = undefined;
  if (held()) return; // `pokeLiveQueries` runs again when the hold ends.
  const now = Date.now();
  let next = Number.POSITIVE_INFINITY;
  for (const query of [...mounted]) {
    if (!query.due) continue;
    const readyAt = query.readyAt();
    if (readyAt <= now) {
      query.due = false;
      query.refresh();
    } else {
      next = Math.min(next, readyAt);
    }
  }
  if (Number.isFinite(next)) runIn(next - now);
}

/** Runs whatever is due, if it may: call it when a query is ready again or a hold ends. */
export const pokeLiveQueries = () => {
  for (const query of mounted) {
    if (query.due) {
      runIn(SETTLE_MS);
      return;
    }
  }
};

/** Something in the database changed: fetch every mounted query again. */
export const noteLiveChange = () => {
  changedAt = Date.now();
  for (const query of mounted) query.due = true;
  if (mounted.size > 0) runIn(SETTLE_MS + Math.random() * SPREAD_MS);
};

/** When the database was last known to change; results fetched before it may be out of date. */
export const liveChangedAt = () => changedAt;

/** Keeps `query` up to date until the returned function runs. */
export const registerLiveQuery = (query: LiveQuery): (() => void) => {
  mounted.add(query);
  if (query.due) runIn(SETTLE_MS);
  return () => {
    mounted.delete(query);
  };
};

const troubleListeners = new Set<() => void>();

/** The server has stopped answering, or has started refusing this browser. */
export const noteLiveTrouble = () => {
  for (const listener of [...troubleListeners]) listener();
};

/** Calls `listener` whenever that happens, until the returned function runs. */
export const onLiveTrouble = (listener: () => void): (() => void) => {
  troubleListeners.add(listener);
  return () => {
    troubleListeners.delete(listener);
  };
};

/** Holds every refetch until the returned function runs; what is due then follows. */
export const holdLiveQueries = (): (() => void) => {
  const hold = {};
  holds.add(hold);
  return () => {
    holds.delete(hold);
    pokeLiveQueries();
  };
};
