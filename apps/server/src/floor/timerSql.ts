/**
 * Time on a shop-floor timer `t` (production_timers), as SQL. A timer counts from its start
 * to its stop, or to now while it is on the machine, less the time it was paused
 * (production_timer_pauses). A pause still open, or one that runs past the stop, counts up to
 * the stop.
 */

/** Where a timer's clock is: its stop, or the database's clock while it has none. */
const endOf = (t: string) => `coalesce(${t}.stopped_at, clock_timestamp())`;

/** Seconds timer `t` was paused, up to its stop or now. */
export const pausedSecondsOf = (t: string) => {
  const end = endOf(t);
  return `coalesce((
    SELECT sum(extract(epoch FROM greatest(least(coalesce(p.ended_at, ${end}), ${end})
                                            - p.started_at, interval '0')))
    FROM production_timer_pauses p WHERE p.timer_id = ${t}.id), 0)::float8`;
};

/** Seconds timer `t` counted: from its start to its stop or now, less its pauses. */
export const netSecondsOf = (t: string) =>
  `greatest(extract(epoch FROM ${endOf(t)} - ${t}.started_at) - ${pausedSecondsOf(t)}, 0)::float8`;

/** Seconds of `kind` time held on operation `o` by timers stopped for now, not yet booked. */
export const heldSecondsOn = (o: string, kind: "setup" | "run") => `coalesce((
    SELECT sum(${netSecondsOf("h")}) FROM production_timers h
    WHERE h.job_operation_id = ${o}.id AND h.held AND h.booking_id IS NULL
      AND h.kind = '${kind}'), 0)::float8`;
