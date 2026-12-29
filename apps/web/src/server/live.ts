import { env } from "cloudflare:workers";
import { createRealtime, rawSql } from "@neon/realtime/server";
import { Pool } from "pg";
import type { FeedRow, LiveAnswer } from "@/lib/live-updates";

/** Ask for a new sealed query this long before the old one lapses. */
const RENEW_EARLY_MS = 10_000;

/**
 * The change feed: which transactions changed something lately. Everyone follows the same
 * query, and it holds transaction numbers only, so no business data reaches Neon's socket.
 */
const feed = rawSql<FeedRow>("SELECT txid::text AS txid, editing FROM live_changes");

/** Where the feed stands, and how to follow it where this stage has Neon Realtime. */
export const liveAnswer = async (): Promise<LiveAnswer> => {
  const [markers, realtime] = await Promise.all([readMarkers(), sealFeed()]);
  return { ...markers, ...(realtime && { realtime }) };
};

/** Must give the same text as `markerOf` (`lib/live-updates.ts`). */
const readMarkers = async (): Promise<{ marker: string; editingMarker: string }> => {
  const pool = new Pool({ connectionString: env.HYPERDRIVE.connectionString, max: 1 });
  try {
    const { rows } = await pool.query<{ marker: string; editingMarker: string }>(
      `SELECT count(*) FILTER (WHERE NOT editing) || ':' ||
           coalesce(sum(txid) FILTER (WHERE NOT editing), 0) AS marker,
         count(*) FILTER (WHERE editing) || ':' ||
           coalesce(sum(txid) FILTER (WHERE editing), 0) AS "editingMarker"
       FROM live_changes`,
    );
    return rows[0] ?? { marker: "0:0", editingMarker: "0:0" };
  } finally {
    await pool.end().catch(() => undefined);
  }
};

const sealFeed = async (): Promise<LiveAnswer["realtime"]> => {
  const { NEON_REALTIME_URL: url, NEON_REALTIME_SECRET: secret, NEON_REALTIME_DB: db } = env;
  if (!url || !secret || !db) return undefined;
  const query = await createRealtime({ secret, db }).seal({ query: feed });
  // A duration, not a time: a tablet's clock may be wrong.
  const renewInMs = Math.max(1_000, query.expiresAt - Date.now() - RENEW_EARLY_MS);
  return { url, query, renewInMs };
};
