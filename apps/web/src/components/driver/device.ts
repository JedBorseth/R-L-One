import { DeliveryCounts, DeliveryOutcome, DriverDay, GeoPoint } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { DRIVER_DAY_KEY } from "@/lib/driver-page";

/**
 * What a driver's phone keeps between visits (docs/transport.md, "Driver mode"): the last
 * day it loaded, so the stops still show without signal, and the deliveries signed but not
 * yet sent. Storage can be blocked or full, so every access may fail; the queue then lives in
 * memory for the session.
 */

const QUEUE = "rl-one:driver-queue";

const attempt = <A>(f: () => A): A | null => {
  try {
    return f();
  } catch {
    return null;
  }
};

const DayJson = Schema.toCodecJson(DriverDay);
const encodeDay = Schema.encodeSync(DayJson);
const decodeDay = Schema.decodeUnknownOption(DayJson);

/** A day as the phone kept it, and when it was loaded (null for one an older version kept). */
export interface KeptDay {
  readonly day: DriverDay;
  readonly loadedAt: Date | null;
}

/** The last day loaded for `account` and `key` (date and driver). */
export const cachedDay = (account: string, key: string): KeptDay | null => {
  const raw = attempt(() => localStorage.getItem(DRIVER_DAY_KEY));
  if (!raw) return null;
  const stored = attempt(
    () => JSON.parse(raw) as { account?: string; key?: string; day?: unknown; at?: number },
  );
  if (!stored || stored.account !== account || stored.key !== key) return null;
  const day = decodeDay(stored.day);
  if (day._tag === "None") return null;
  return {
    day: day.value,
    loadedAt: typeof stored.at === "number" ? new Date(stored.at) : null,
  };
};

export const cacheDay = (account: string, key: string, day: DriverDay) =>
  attempt(() =>
    localStorage.setItem(
      DRIVER_DAY_KEY,
      JSON.stringify({ account, key, day: encodeDay(day), at: Date.now() }),
    ),
  );

/** A delivery signed on the phone, or one not delivered (no signature), waiting to be sent. */
export const QueuedDelivery = Schema.Struct({
  key: Schema.String,
  account: Schema.String,
  tripNo: Schema.Int,
  despatchNo: Schema.Int,
  customerName: Schema.String,
  outcome: DeliveryOutcome,
  receiverName: Schema.String,
  note: Schema.String,
  /** What was counted; missing on a delivery queued by an older version. */
  ...DeliveryCounts,
  location: Schema.NullOr(GeoPoint),
  /** ISO time it was signed. */
  capturedAt: Schema.String,
  /** The receipt JPEG, base64; "" when not delivered. */
  receipt: Schema.String,
  /**
   * The customer's copy JPEG, base64: the BOL, when, who received it and the signature, without
   * the photo, the location or the note. Missing on a delivery queued by an older version.
   */
  customerCopy: Schema.optional(Schema.String),
  /** Why the server refused it; a refused delivery is not sent again by itself. */
  refused: Schema.optional(Schema.String),
});
export type QueuedDelivery = typeof QueuedDelivery.Type;

const decodeQueue = Schema.decodeUnknownOption(Schema.Array(QueuedDelivery));
let memory: ReadonlyArray<QueuedDelivery> | null = null;

export const readQueue = (): ReadonlyArray<QueuedDelivery> => {
  if (memory) return memory;
  const raw = attempt(() => localStorage.getItem(QUEUE));
  const parsed = raw ? attempt(() => JSON.parse(raw) as unknown) : null;
  const queue = parsed ? decodeQueue(parsed) : null;
  return queue?._tag === "Some" ? queue.value : [];
};

/** Saves the queue; false when the phone's storage refused it (kept in memory instead). */
export const writeQueue = (queue: ReadonlyArray<QueuedDelivery>): boolean => {
  const saved = attempt(() => {
    localStorage.setItem(QUEUE, JSON.stringify(queue));
    return true;
  });
  memory = saved ? null : queue;
  return saved === true;
};

export const toBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};

export const fromBase64 = (text: string): Uint8Array =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
