import { DeliveryOutcome, type StopDelivery } from "@rl-one/domain";
import * as Schema from "effect/Schema";

/**
 * A despatch's delivery record (driver mode) as flat columns, for any read that joins
 * `stop_deliveries sd` and `auth_user sdu ON sdu.id = sd.recorded_by`.
 */
export const DELIVERY_COLUMNS = `
  sd.trip_no AS "deliveryTripNo", sd.outcome AS "deliveryOutcome",
  sd.receiver_name AS "deliveryReceiver", sd.note AS "deliveryNote",
  sd.latitude::float8 AS "deliveryLat", sd.longitude::float8 AS "deliveryLng",
  sd.captured_at AS "deliveryCapturedAt", sdu.name AS "deliveryRecordedBy"`;

export const DELIVERY_JOIN = `
  LEFT JOIN stop_deliveries sd ON sd.despatch_no = d.despatch_no
  LEFT JOIN auth_user sdu ON sdu.id = sd.recorded_by`;

export const DeliveryFields = {
  deliveryTripNo: Schema.NullOr(Schema.Int),
  deliveryOutcome: Schema.NullOr(DeliveryOutcome),
  deliveryReceiver: Schema.NullOr(Schema.String),
  deliveryNote: Schema.NullOr(Schema.String),
  deliveryLat: Schema.NullOr(Schema.Number),
  deliveryLng: Schema.NullOr(Schema.Number),
  deliveryCapturedAt: Schema.NullOr(Schema.Date),
  deliveryRecordedBy: Schema.NullOr(Schema.String),
};

type DeliveryRow = {
  readonly [K in keyof typeof DeliveryFields]: (typeof DeliveryFields)[K]["Type"];
};

export const deliveryOf = (row: DeliveryRow): StopDelivery | null =>
  row.deliveryOutcome === null || row.deliveryCapturedAt === null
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
        recordedBy: row.deliveryRecordedBy,
      };
