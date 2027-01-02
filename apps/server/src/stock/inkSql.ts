/**
 * Ink stock (docs/ink.md) as plain SQL fragments shared by Stock, Ink, Ink to order, the
 * dashboard's queues and a job's board badge, so all of them agree on what is short. The rules
 * match `inkCovers` and `inkToOrderQty` in the domain.
 *
 * Aliases: `i` an `ink_parts` row, `ip` its part, `f` its figures (`INK_FIGURES`).
 */

/** Plate `t` is the print plate set spec version `v` names (in use, matched without case). */
const PLATE_OF = (v: string, t: string) => `${t}.kind = 'plate' AND ${t}.condition <> 'retired'
  AND ${v}.print_ref <> '' AND upper(${t}.number) = upper(btrim(${v}.print_ref))`;

/** Spec version `v`'s plate prints a colour linked to ink `i`. */
export const PRINTS_WITH_INK = (v: string) => `EXISTS (
  SELECT 1 FROM tooling it JOIN plate_inks ipi ON ipi.tooling_id = it.id
  WHERE ${PLATE_OF(v, "it")} AND ipi.part_id = i.part_id AND ipi.colour = ANY (it.colours))`;

/** Ink `i` booked against job `w`, net of returns. */
export const INK_BOOKED = (w: string) => `coalesce((
  SELECT sum(mi.quantity) FROM material_issues mi
  WHERE mi.wo_no = ${w}.wo_no AND mi.part_id = i.part_id), 0)::float8`;

/**
 * Job `jw` (part `jp`, spec version `jv`) is still to print with ink `i`: open or in progress,
 * its item's plate prints with the ink, and none of the ink is booked against it yet.
 */
export const INK_JOB_WHERE = `jw.status IN ('open', 'in_progress')
  AND ${PRINTS_WITH_INK("jv")} AND ${INK_BOOKED("jw")} <= 0`;

export const INK_JOBS_FROM = `works_orders jw
  JOIN parts jp ON jp.id = jw.part_id
  JOIN LATERAL job_design(jp.spec_version_id, jw.kept_design) jv ON true`;

/**
 * Ink `i`'s figures as `f`: physical and free stock (free: not held for a job), outstanding on
 * open PO lines, the open jobs still to print with it and what they need, and the earliest open
 * PO line for it.
 */
export const INK_FIGURES = `
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(pl.quantity), 0)::float8 AS physical,
           coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NULL), 0)::float8 AS free
    FROM pallets pl WHERE pl.part_id = i.part_id AND pl.quantity > 0
  ) fs
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(greatest(ol.quantity - ol.received_qty, 0)), 0)::float8 AS on_order
    FROM purchase_order_lines ol
    WHERE ol.part_id = i.part_id AND ol.status IN ('open', 'part_received')
  ) fo
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS jobs FROM ${INK_JOBS_FROM} WHERE ${INK_JOB_WHERE}
  ) fj
  LEFT JOIN LATERAL (
    SELECT ol.po_no, ol.due_on FROM purchase_order_lines ol
    WHERE ol.part_id = i.part_id AND ol.status IN ('open', 'part_received')
      AND ol.quantity > ol.received_qty
    ORDER BY ol.due_on NULLS LAST, ol.po_no LIMIT 1
  ) fp ON true
  CROSS JOIN LATERAL (
    SELECT fs.physical, fs.free, fo.on_order, fj.jobs,
           (fj.jobs * i.job_qty)::float8 AS demand,
           fp.po_no AS next_po_no, fp.due_on AS next_due_on
  ) f`;

/** `stock` covers ink `i`'s open jobs (`inkCovers`). */
const COVERS = (stock: string) => `(f.jobs = 0
  OR (i.job_qty > 0 AND ${stock} >= f.jobs * i.job_qty)
  OR (i.job_qty = 0 AND ${stock} > 0))`;

/** Free stock plus on order does not cover the ink's open jobs: Ink to order. */
export const INK_SHORT_FOR_JOBS = `(NOT ${COVERS("f.free + f.on_order")})`;

/** Free stock does not cover the ink's open jobs, but what is on order does. */
export const INK_WAITING_FOR_ORDER = `(NOT ${COVERS("f.free")} AND ${COVERS("f.free + f.on_order")})`;

/** Stock ink below its minimum, or at or below its re-order level (free plus on order). */
export const INK_BELOW_MIN = `(i.ink_type = 'stock'
  AND ((ip.min_stock > 0 AND f.free + f.on_order < ip.min_stock)
       OR (ip.reorder_level > 0 AND f.free + f.on_order <= ip.reorder_level)))`;

export const INKS_FROM = `ink_parts i JOIN parts ip ON ip.id = i.part_id ${INK_FIGURES}`;

/** Active inks short for open jobs (the "Ink to order" queue). */
export const INK_TO_ORDER_COUNT = `(SELECT count(*)::int FROM ${INKS_FROM}
  WHERE ip.active AND ${INK_SHORT_FOR_JOBS})`;

/** Active stock inks below their minimum (the "Ink below minimum" queue). */
export const INK_BELOW_MIN_COUNT = `(SELECT count(*)::int FROM ${INKS_FROM}
  WHERE ip.active AND ${INK_BELOW_MIN})`;

/**
 * The inks job `w` (its item's spec version `v`) waits for, as a JSON array of `JobInkStatus`: each
 * ink its item's plate prints with, none booked against the job yet, that free stock does not cover
 * (on order when what is on order does, late once that is due before `today`, an SQL date; else to
 * order).
 */
export const jobInk = (today: string) => `coalesce((
  SELECT json_agg(json_build_object('colour', x.colour, 'state', x.state, 'poNo', x.po_no,
                                    'dueOn', x.due_on) ORDER BY x.colour)
  FROM (
    SELECT i.colour,
           CASE WHEN ${INK_SHORT_FOR_JOBS} THEN 'to_order'
                WHEN f.next_due_on < ${today} THEN 'late'
                ELSE 'on_order' END AS state,
           CASE WHEN ${INK_SHORT_FOR_JOBS} THEN NULL ELSE f.next_po_no END AS po_no,
           CASE WHEN ${INK_SHORT_FOR_JOBS} THEN NULL ELSE f.next_due_on::text END AS due_on
    FROM ${INKS_FROM}
    WHERE w.status IN ('open', 'in_progress') AND ip.active
      AND ${PRINTS_WITH_INK("v")}
      AND ${INK_BOOKED("w")} <= 0
      AND (${INK_SHORT_FOR_JOBS} OR ${INK_WAITING_FOR_ORDER})
  ) x), '[]'::json)`;
