import type {
  MaterializedLiveQuerySubscription,
  RealtimeClient,
  SealedLiveQuery,
} from "@neon/realtime/client";
import { useEffect } from "react";
import { noteEditingChange } from "@/lib/editing";
import {
  holdLiveQueries,
  noteLiveChange,
  noteLiveTrouble,
  pokeLiveQueries,
} from "@/lib/live-queries";

/** A row of the feed: a transaction that changed something (`live_changes`). */
export interface FeedRow {
  readonly txid: string;
  /** Only that someone started or stopped editing a page (`lib/editing.ts`). */
  readonly editing?: boolean;
}

/** What `/api/live` answers (`routes/api/live.ts`). */
export interface LiveAnswer {
  /** Identifies the feed's contents (`markerOf`): it differs once anything has changed. */
  readonly marker: string;
  /** The same for who is editing what, which `marker` leaves out. */
  readonly editingMarker?: string;
  /** Where to follow the feed as it happens. Absent where Neon Realtime isn't set up. */
  readonly realtime?: {
    readonly url: string;
    readonly query: SealedLiveQuery<FeedRow>;
    /** Ask for the next one this soon: a sealed query lasts a minute. */
    readonly renewInMs: number;
  };
}

/** How often to ask whether anything changed while there is no live connection. */
const POLL_MS = 10_000;
const ASK_TIMEOUT_MS = 15_000;
/** How often to try again once signed out or refused. */
const REFUSED_MS = 60_000;

/** The same text as the server's `count(*) || ':' || sum(txid)`. */
export const markerOf = (rows: ReadonlyArray<FeedRow>): string =>
  `${rows.length}:${rows.reduce((sum, row) => sum + BigInt(row.txid), 0n)}`;

interface LiveUpdatesOptions {
  readonly onChange: () => void;
  /** Someone started or stopped editing a page. */
  readonly onEditing?: () => void;
  /** Asking has started to fail or be refused: once, until it works again. */
  readonly onTrouble?: () => void;
  /** Asks `/api/live`; null when signed out or refused. Rejects when it can't be reached. */
  readonly ask?: () => Promise<LiveAnswer | null>;
  readonly connect?: (url: string) => Promise<RealtimeClient>;
}

const askServer = async (): Promise<LiveAnswer | null> => {
  const response = await fetch("/api/live", {
    cache: "no-store",
    signal: AbortSignal.timeout(ASK_TIMEOUT_MS),
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error(`/api/live answered ${response.status}`);
  return (await response.json()) as LiveAnswer;
};

const connectTo = async (url: string) => {
  const { createRealtimeClient } = await import("@neon/realtime/client");
  return createRealtimeClient({ url });
};

/**
 * Follows the database's change feed and calls `onChange` whenever it moves, until the
 * returned function runs.
 *
 * Neon pushes each change over a WebSocket. The query behind it is sealed by `/api/live` for a
 * minute at a time, so a signed-out browser stops hearing about changes within one. Without
 * that connection (local development, an outage) the same endpoint is asked every ten seconds
 * whether the feed has moved. A hidden tab lets the connection lapse and catches up when it is
 * shown again.
 */
export function startLiveUpdates({
  onChange,
  onEditing,
  onTrouble,
  ask = askServer,
  connect = connectTo,
}: LiveUpdatesOptions): () => void {
  let stopped = false;
  let asking = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const markers: { data?: string; editing?: string } = {};
  let working = true;
  let client: RealtimeClient | undefined;
  let subscription: MaterializedLiveQuerySubscription<FeedRow> | undefined;

  const hidden = () => document.visibilityState === "hidden";
  const live = () => subscription?.getState().status === "live";

  const sawMarker = (which: keyof typeof markers, next: string) => {
    const moved = markers[which] !== undefined && markers[which] !== next;
    markers[which] = next;
    if (moved) (which === "data" ? onChange : onEditing)?.();
  };

  const heard = (works: boolean) => {
    const broke = working && !works;
    working = works;
    if (broke && !stopped) onTrouble?.();
  };

  const disconnect = () => {
    subscription = undefined;
    client?.close();
    client = undefined;
  };

  const follow = async ({ url, query }: NonNullable<LiveAnswer["realtime"]>) => {
    const status = subscription?.getState().status;
    if (subscription && status !== "error" && status !== "closed") {
      // Not awaited: it settles only once Neon answers, which may be never while offline.
      subscription.renew(query).catch(() => {});
      return;
    }
    disconnect();
    const next = await connect(url);
    if (stopped) {
      next.close();
      return;
    }
    client = next;
    const following = next.subscribe<FeedRow>(query);
    subscription = following;
    following.onChange(({ status, data }) => {
      if (subscription !== following) return;
      if (status === "live") {
        if (!data) return;
        sawMarker("data", markerOf(data.filter((row) => !row.editing)));
        sawMarker("editing", markerOf(data.filter((row) => row.editing)));
      } else if (status !== "connecting") {
        askIn(1_000 + Math.random() * 1_000);
      }
    });
  };

  const askIn = (ms: number) => {
    clearTimeout(timer);
    // While hidden nothing is asked; `onVisible` starts again.
    if (!stopped && !hidden()) timer = setTimeout(() => void tick(), ms);
  };

  const tick = async () => {
    if (stopped || asking || hidden()) return;
    asking = true;
    let nextMs = POLL_MS;
    try {
      const answer = await ask().catch((error: unknown) => {
        heard(false);
        throw error;
      });
      if (stopped) return;
      heard(answer !== null);
      if (answer === null) {
        disconnect();
        nextMs = REFUSED_MS;
      } else {
        // The live connection says what moved sooner and in order.
        if (!live()) {
          sawMarker("data", answer.marker);
          if (answer.editingMarker !== undefined) sawMarker("editing", answer.editingMarker);
        }
        if (answer.realtime) {
          await follow(answer.realtime);
          if (live()) nextMs = answer.realtime.renewInMs;
        }
      }
    } catch {
      // Offline, mid-deploy or refused by Neon: ask again at the next poll.
    } finally {
      asking = false;
      askIn(nextMs);
    }
  };

  const onVisible = () => {
    if (hidden()) clearTimeout(timer);
    else void tick();
  };
  const onOnline = () => void tick();

  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", onOnline);
  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("online", onOnline);
    disconnect();
  };
}

/** Keeps every staff screen up to date while `enabled` (an active member of staff). */
export function useLiveUpdates(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const stop = startLiveUpdates({
      onChange: noteLiveChange,
      onEditing: noteEditingChange,
      onTrouble: noteLiveTrouble,
    });
    document.addEventListener("visibilitychange", pokeLiveQueries);
    return () => {
      document.removeEventListener("visibilitychange", pokeLiveQueries);
      stop();
    };
  }, [enabled]);
}

/**
 * Stops live refetches while `held`: for a form that starts again from the saved record when
 * that record changes, so somebody else's change never throws away what is being typed.
 */
export function useHoldLiveUpdates(held: boolean) {
  useEffect(() => (held ? holdLiveQueries() : undefined), [held]);
}
