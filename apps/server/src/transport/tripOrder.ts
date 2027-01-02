import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/** Delivery stops (`trip_stops`) and collection stops (`trip_pickups`) share one `seq`. */
export type OrderItem =
  | { readonly kind: "stop"; readonly despatchNo: number }
  | { readonly kind: "pickup"; readonly pickupId: number };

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

export const nextSeq = (sql: SqlClient.SqlClient, tripNo: number) =>
  sql`(SELECT coalesce(max(seq), 0) + 1
       FROM (SELECT seq FROM trip_stops WHERE trip_no = ${tripNo}
             UNION ALL SELECT seq FROM trip_pickups WHERE trip_no = ${tripNo}) o)`;

/** Inside the caller's transaction. */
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
 * Each collection stop after `afterStops` of them when `placed` is given, else after the delivery
 * stop it followed in `current`.
 */
export const arrange = (
  current: ReadonlyArray<OrderItem>,
  stops: ReadonlyArray<number>,
  placed?: ReadonlyArray<{ readonly pickupId: number; readonly afterStops: number }>,
): Array<OrderItem> => {
  const places: Array<{ readonly pickupId: number; readonly at: number }> = [];
  if (placed) {
    for (const { pickupId, afterStops } of placed)
      places.push({ pickupId, at: Math.min(Math.max(afterStops, 0), stops.length) });
  } else {
    let at = 0;
    for (const item of current)
      if (item.kind === "pickup") places.push({ pickupId: item.pickupId, at });
      else at = stops.indexOf(item.despatchNo) + 1 || at;
  }
  const pickupsAt = (at: number) =>
    places
      .filter((place) => place.at === at)
      .map(({ pickupId }): OrderItem => ({ kind: "pickup", pickupId }));
  return [
    ...pickupsAt(0),
    ...stops.flatMap((despatchNo, i) => [
      { kind: "stop", despatchNo } as const,
      ...pickupsAt(i + 1),
    ]),
  ];
};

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
 * Says once in the trip's History that the order changed: `seq` itself isn't recorded, since moving
 * one stop numbers them all again.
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
