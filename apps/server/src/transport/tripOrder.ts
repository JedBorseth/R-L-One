import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * A delivery trip's order: its delivery stops (`trip_stops`) and collection stops
 * (`trip_pickups`) share one `seq` (docs/transport.md, "Collection stops"). These keep the two
 * in step.
 */
export type OrderItem =
  | { readonly kind: "stop"; readonly despatchNo: number }
  | { readonly kind: "pickup"; readonly pickupId: number };

/** The trip's stops of both kinds, in order. */
export const readOrder = (sql: SqlClient.SqlClient, tripNo: number) =>
  sql<{ kind: "stop" | "pickup"; id: number }>`
    SELECT 'stop' AS kind, despatch_no AS id, seq FROM trip_stops WHERE trip_no = ${tripNo}
    UNION ALL
    SELECT 'pickup', id, seq FROM trip_pickups WHERE trip_no = ${tripNo}
    ORDER BY seq, kind DESC
  `.pipe(
    Effect.orDie,
    Effect.map((rows) =>
      rows.map(
        (r): OrderItem =>
          r.kind === "stop"
            ? { kind: "stop", despatchNo: Number(r.id) }
            : { kind: "pickup", pickupId: Number(r.id) },
      ),
    ),
  );

/** Number the trip's stops 1, 2, … in `items`' order. Inside the caller's transaction. */
export const writeOrder = (
  sql: SqlClient.SqlClient,
  tripNo: number,
  items: ReadonlyArray<OrderItem>,
) =>
  Effect.gen(function* () {
    // Out of the way first: (trip_no, seq) is the key of trip_stops.
    yield* sql`UPDATE trip_stops SET seq = seq + 100000 WHERE trip_no = ${tripNo}`;
    let seq = 0;
    for (const item of items) {
      seq++;
      if (item.kind === "stop")
        yield* sql`
          UPDATE trip_stops SET seq = ${seq}
          WHERE trip_no = ${tripNo} AND despatch_no = ${item.despatchNo}
        `;
      else
        yield* sql`
          UPDATE trip_pickups SET seq = ${seq}
          WHERE trip_no = ${tripNo} AND id = ${item.pickupId}
        `;
    }
  }).pipe(Effect.orDie);

/**
 * The order with delivery stops `stops` and the collection stops placed: each after
 * `afterStops` of them when `placed` is given (in its order), else after the delivery stop it
 * followed in `current` (the start when that one is gone and none kept came before it).
 */
export const arrange = (
  current: ReadonlyArray<OrderItem>,
  stops: ReadonlyArray<number>,
  placed?: ReadonlyArray<{ readonly pickupId: number; readonly afterStops: number }>,
): Array<OrderItem> => {
  const buckets: Array<Array<number>> = stops.map(() => []);
  buckets.push([]);
  if (placed) {
    for (const p of placed)
      buckets[Math.min(Math.max(p.afterStops, 0), stops.length)]!.push(p.pickupId);
  } else {
    let after = 0;
    for (const item of current) {
      if (item.kind === "stop") {
        const at = stops.indexOf(item.despatchNo);
        if (at >= 0) after = at + 1;
      } else buckets[after]!.push(item.pickupId);
    }
  }
  const out: Array<OrderItem> = buckets[0]!.map((pickupId) => ({ kind: "pickup", pickupId }));
  stops.forEach((despatchNo, i) => {
    out.push({ kind: "stop", despatchNo });
    for (const pickupId of buckets[i + 1]!) out.push({ kind: "pickup", pickupId });
  });
  return out;
};
