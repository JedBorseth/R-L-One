import {
  CollectedPallets,
  DeliveryOutcome,
  PastDelivery,
  ShortLine,
  type StopDelivery,
} from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";

/**
 * A despatch's delivery record (driver mode) as flat columns, for any read that joins
 * `stop_deliveries sd` and `auth_user sdu ON sdu.id = sd.recorded_by`.
 */
export const DELIVERY_COLUMNS = `
  sd.trip_no AS "deliveryTripNo", sd.outcome AS "deliveryOutcome",
  sd.receiver_name AS "deliveryReceiver", sd.note AS "deliveryNote",
  sd.latitude::float8 AS "deliveryLat", sd.longitude::float8 AS "deliveryLng",
  sd.captured_at AS "deliveryCapturedAt", sd.recorded_at AS "deliveryRecordedAt",
  sdu.name AS "deliveryRecordedBy", sd.recorded_by AS "deliveryRecordedById",
  sd.short_lines AS "deliveryShortLines", sd.empty_pallets AS "deliveryEmptyPallets"`;

export const DELIVERY_JOIN = `
  LEFT JOIN stop_deliveries sd ON sd.despatch_no = d.despatch_no
  LEFT JOIN auth_user sdu ON sdu.id = sd.recorded_by`;

/**
 * As `DELIVERY_JOIN`, for a trip's stop `ts` (left joined): what happened on that trip. A stop
 * not delivered shows its attempt, whatever became of the BOL on a later trip.
 */
export const STOP_DELIVERY_JOIN = `
  LEFT JOIN LATERAL (
    SELECT h.trip_no, h.outcome, h.receiver_name, h.note, h.latitude, h.longitude, h.captured_at,
           h.recorded_at, h.recorded_by, h.short_lines, h.empty_pallets
    FROM delivery_history h WHERE h.id = ts.not_delivered_id
    UNION ALL
    SELECT s.trip_no, s.outcome, s.receiver_name, s.note, s.latitude, s.longitude, s.captured_at,
           s.recorded_at, s.recorded_by, s.short_lines, s.empty_pallets
    FROM stop_deliveries s
    WHERE s.despatch_no = d.despatch_no AND ts.not_delivered_id IS NULL
  ) sd ON true
  LEFT JOIN auth_user sdu ON sdu.id = sd.recorded_by`;

/**
 * Whether trip stop `ts` has had its outcome: delivered, or came back. Left false, the trip
 * still has it to do.
 */
export const STOP_DONE = `
  (ts.not_delivered_id IS NOT NULL
   OR EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = ts.despatch_no))`;

/**
 * The attempt BOL `no` came back from while no delivery of it stands, as a FROM item of at most
 * one row: `delivery_history`'s columns.
 */
export const cameBackSql = (no: string) => `
  (SELECT h.* FROM delivery_history h
   WHERE h.despatch_no = ${no} AND h.replaced_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = ${no})
   ORDER BY h.id DESC LIMIT 1)`;

/**
 * When BOL `d` was first known to be signed for: a proof of delivery uploaded, or its signed copy
 * marked as on file. Null without one, and for one older than an attempt it came back from.
 */
export const signedAtSql = (d: string) => `
  (SELECT min(sg.at)
   FROM (SELECT ${d}.proof_on_file_at AS at
         UNION ALL
         SELECT p.uploaded_at FROM despatch_proofs p WHERE p.despatch_no = ${d}.despatch_no) sg
   WHERE sg.at > coalesce((SELECT max(h.recorded_at) FROM delivery_history h
                           WHERE h.despatch_no = ${d}.despatch_no AND h.replaced_at IS NULL),
                          '-infinity'))`;

/**
 * Whether BOL `d` waits for another trip after being taken off one: not delivered since, by a
 * driver or by a signed copy, uploaded or on file, nor come back (`cameBackSql` says that one).
 */
export const offTripSql = (d: string) => `
  (${d}.off_trip_no IS NOT NULL AND ${d}.proof_on_file_at IS NULL
   AND NOT EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = ${d}.despatch_no)
   AND NOT EXISTS (SELECT 1 FROM despatch_proofs dpr WHERE dpr.despatch_no = ${d}.despatch_no))`;

export const DeliveryFields = {
  deliveryTripNo: Schema.NullOr(Schema.Int),
  deliveryOutcome: Schema.NullOr(DeliveryOutcome),
  deliveryReceiver: Schema.NullOr(Schema.String),
  deliveryNote: Schema.NullOr(Schema.String),
  deliveryLat: Schema.NullOr(Schema.Number),
  deliveryLng: Schema.NullOr(Schema.Number),
  deliveryCapturedAt: Schema.NullOr(Schema.Date),
  deliveryRecordedAt: Schema.NullOr(Schema.Date),
  deliveryRecordedBy: Schema.NullOr(Schema.String),
  deliveryRecordedById: Schema.NullOr(Schema.String),
  deliveryShortLines: Schema.NullOr(Schema.Array(ShortLine)),
  deliveryEmptyPallets: Schema.NullOr(Schema.Array(CollectedPallets)),
};

type DeliveryRow = {
  readonly [K in keyof typeof DeliveryFields]: (typeof DeliveryFields)[K]["Type"];
};

export const deliveryOf = (row: DeliveryRow): StopDelivery | null =>
  row.deliveryOutcome === null || row.deliveryCapturedAt === null || row.deliveryRecordedAt === null
    ? null
    : {
        tripNo: row.deliveryTripNo,
        outcome: row.deliveryOutcome,
        receiverName: row.deliveryReceiver ?? "",
        note: row.deliveryNote ?? "",
        location:
          row.deliveryLat === null || row.deliveryLng === null
            ? null
            : { lat: row.deliveryLat, lng: row.deliveryLng },
        capturedAt: row.deliveryCapturedAt,
        recordedAt: row.deliveryRecordedAt,
        recordedBy: row.deliveryRecordedBy,
        recordedById: row.deliveryRecordedById,
        shortLines: row.deliveryShortLines ?? [],
        emptyPallets: row.deliveryEmptyPallets ?? [],
      };

/** `cameBackSql`'s row `cb` as a `StopDelivery` in JSON, null without one. */
export const CAME_BACK_JSON = `
  CASE WHEN cb.id IS NOT NULL THEN json_build_object(
    'tripNo', cb.trip_no, 'outcome', cb.outcome, 'receiverName', '', 'note', cb.note,
    'location', CASE WHEN cb.latitude IS NOT NULL
                     THEN json_build_object('lat', cb.latitude::float8,
                                            'lng', cb.longitude::float8) END,
    'capturedAt', cb.captured_at, 'recordedAt', cb.recorded_at,
    'recordedBy', (SELECT cbu.name FROM auth_user cbu WHERE cbu.id = cb.recorded_by),
    'recordedById', cb.recorded_by) END`;

/** `TripStop.wentAgain` of BOL `d` on trip stop `ts`. */
export const WENT_AGAIN = `
  CASE WHEN ts.not_delivered_id IS NOT NULL THEN coalesce(
    (SELECT json_build_object(
       'tripNo', o.trip_no,
       'delivered', EXISTS (SELECT 1 FROM stop_deliveries s WHERE s.despatch_no = o.despatch_no),
       'outcome', (SELECT s.outcome FROM stop_deliveries s WHERE s.despatch_no = o.despatch_no))
     FROM trip_stops o
     WHERE o.despatch_no = d.despatch_no AND o.not_delivered_id IS NULL
     LIMIT 1),
    (SELECT json_build_object('tripNo', s.trip_no, 'delivered', true, 'outcome', s.outcome)
     FROM stop_deliveries s WHERE s.despatch_no = d.despatch_no)) END`;

const PAST = `
  SELECT h.id, h.trip_no AS "tripNo", h.outcome, h.receiver_name AS "receiverName", h.note,
         CASE WHEN h.latitude IS NOT NULL
              THEN json_build_object('lat', h.latitude::float8, 'lng', h.longitude::float8)
         END AS location,
         h.captured_at AS "capturedAt", h.recorded_at AS "recordedAt", hu.name AS "recordedBy",
         h.recorded_by AS "recordedById", h.replaced_at AS "replacedAt", hr.name AS "replacedBy",
         h.short_lines AS "shortLines", h.empty_pallets AS "emptyPallets",
         h.replaced_reason AS "replacedReason", h.size_bytes IS NOT NULL AS "hasReceipt"
  FROM delivery_history h
  LEFT JOIN auth_user hu ON hu.id = h.recorded_by
  LEFT JOIN auth_user hr ON hr.id = h.replaced_by
  WHERE h.despatch_no = d.despatch_no`;

/** `DespatchDetail.pastDeliveries` of `despatch_notes d`, read with `decodePastDeliveries`. */
export const PAST_DELIVERIES_COLUMN = `${jsonRows(
  PAST,
  `x."recordedAt", x."replacedAt" NULLS LAST, x.id`,
)} AS "pastDeliveries"`;
export const decodePastDeliveries = decodeJsonRows(PastDelivery);
