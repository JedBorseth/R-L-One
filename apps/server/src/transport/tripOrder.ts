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
            ? { kind: "stop", despatchNo: r.id }
            : { kind: "pickup", pickupId: r.id },
      ),
    ),
  );

/** The place after the trip's last stop of either kind. */
export const nextSeq = (sql: SqlClient.SqlClient, tripNo: number) =>
  sql`(SELECT coalesce(max(seq), 0) + 1
       FROM (SELECT seq FROM trip_stops WHERE trip_no = ${tripNo}
             UNION ALL SELECT seq FROM trip_pickups WHERE trip_no = ${tripNo}) o)`;

/** Number the trip's stops 1, 2, … in `items`' order. Inside the caller's transaction. */
export const writeOrder = (
  sql: SqlClient.SqlClient,
  tripNo: number,
  items: ReadonlyArray<OrderItem>,
) =>
  Effect.gen(function* () {
    // Out of the way first: (trip_no, seq) is the key of trip_stops.
    yield* sql`UPDATE trip_stops SET seq = seq + 100000 WHERE trip_no = ${tripNo}`;
    for (const [i, item] of items.entries())
      yield* item.kind === "stop"
        ? sql`
            UPDATE trip_stops SET seq = ${i + 1}
            WHERE trip_no = ${tripNo} AND despatch_no = ${item.despatchNo}
          `
        : sql`
            UPDATE trip_pickups SET seq = ${i + 1}
            WHERE trip_no = ${tripNo} AND id = ${item.pickupId}
          `;
  });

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

/** What a trip holds, by name, in the order it goes in: stops, planned lines, then PO lines. */
const namesInOrder = (sql: SqlClient.SqlClient, tripNo: number) =>
  sql<{ key: string; name: string }>`
    SELECT key, name FROM (
      SELECT 1 AS part, seq, 'stop' || despatch_no AS key, 'BOL ' || despatch_no AS name
      FROM trip_stops WHERE trip_no = ${tripNo}
      UNION ALL
      SELECT 1, seq, 'pickup' || id,
             coalesce(nullif(description, ''), supplier_code, 'Collection stop')
      FROM trip_pickups WHERE trip_no = ${tripNo}
      UNION ALL
      SELECT 2, t.seq, 'line' || l.id, l.order_no || '/' || l.line_no
      FROM trip_order_lines t JOIN sales_order_lines l ON l.id = t.sales_order_line_id
      WHERE t.trip_no = ${tripNo}
      UNION ALL
      SELECT 3, t.seq, 'po' || l.id, 'PO ' || l.po_no || '/' || l.line_no
      FROM trip_collections t JOIN purchase_order_lines l ON l.id = t.purchase_order_line_id
      WHERE t.trip_no = ${tripNo} AND t.pickup_id IS NULL
    ) o
    ORDER BY part, seq, key
  `.pipe(Effect.orDie);

/**
 * Runs `save`, and when it changes the order of what stays on the trip, says so once in the
 * trip's History (docs/change-history.md, "Trips"): `seq` itself isn't recorded, since moving
 * one stop numbers them all again. What came on or went off is recorded by its own row.
 */
export const notingTripOrder =
  (sql: SqlClient.SqlClient, tripNo: number) =>
  <A, E, R>(save: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.gen(function* () {
      const before = yield* namesInOrder(sql, tripNo);
      const result = yield* save;
      const after = yield* namesInOrder(sql, tripNo);
      const kept = (list: typeof before, other: typeof before) => {
        const keys = new Set(other.map((o) => o.key));
        return list.filter((o) => keys.has(o.key)).map((o) => o.key);
      };
      if (kept(before, after).join() !== kept(after, before).join()) {
        const changes = { stop_order: [before.map((o) => o.name), after.map((o) => o.name)] };
        yield* sql`
          SELECT note_change('trips', ${String(tripNo)}, 'update', 'trips', ${String(tripNo)},
                             NULL, ${JSON.stringify(changes)}::text::jsonb)
        `.pipe(Effect.orDie);
      }
      return result;
    });
