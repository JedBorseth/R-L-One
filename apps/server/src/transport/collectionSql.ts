/**
 * Less what was received or what trips other than `exceptTrip` (an SQL expression) have collected,
 * whichever is more, so goods collected but not yet booked in are not fetched twice.
 */
export const toCollectSql = (exceptTrip: string | null) => `
  (CASE WHEN l.status IN ('open', 'part_received')
        THEN greatest(l.quantity - greatest(l.received_qty, coalesce((
               SELECT sum(oc.collected_qty) FROM trip_collections oc
               WHERE oc.purchase_order_line_id = l.id
                 ${exceptTrip === null ? "" : `AND oc.trip_no <> ${exceptTrip}`}), 0)), 0)
        ELSE 0 END)`;
