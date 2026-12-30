import {
  CustomerSheetReceipt,
  CustomerSheetRpcs,
  InvalidState,
  JobCustomerSheets,
  NotFound,
  ValidationFailed,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { References } from "../shared/References.ts";

const decodeJobs = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({ woNo: Schema.Int, status: Schema.String, labourOnly: Schema.Boolean }),
  ),
);
const decodeReceipts = Schema.decodeUnknownEffect(Schema.Array(CustomerSheetReceipt));
const decodeRemoved = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ woNo: Schema.Int })));

/** A customer's own sheets for a labour-only job: received against it, never into stock. */
export const CustomerSheetHandlers = CustomerSheetRpcs.toLayer(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const references = yield* References;

    const findJob = Effect.fn("customerSheets.job")(function* (woNo: number) {
      const [job] = yield* sql`
        SELECT w.wo_no AS "woNo", w.status,
               (v.id IS NOT NULL AND NOT v.bought_in AND v.stock_board_part_id IS NULL
                AND v.supplier_material_id IS NULL
                AND NOT EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no))
                 AS "labourOnly"
        FROM works_orders w
        JOIN parts p ON p.id = w.part_id
        LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
        WHERE w.wo_no = ${woNo}
      `.pipe(Effect.flatMap(decodeJobs), Effect.orDie);
      if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
      return job;
    });

    const read = Effect.fn("customerSheets.read")(function* (woNo: number) {
      const job = yield* findJob(woNo);
      const receipts = yield* sql`
        SELECT r.id, r.sheets, r.description, r.reference, r.location_code AS "locationCode",
               r.received_on::text AS "receivedOn",
               (SELECT u.name FROM auth_user u WHERE u.id = r.created_by) AS "createdByName"
        FROM customer_sheet_receipts r
        WHERE r.wo_no = ${woNo} AND r.removed_at IS NULL
        ORDER BY r.received_on, r.id
      `.pipe(Effect.flatMap(decodeReceipts), Effect.orDie);
      return new JobCustomerSheets({
        woNo,
        labourOnly: job.labourOnly,
        sheets: receipts.reduce((sum, r) => sum + r.sheets, 0),
        receipts,
      });
    });

    return {
      jobCustomerSheets: ({ woNo }) => read(woNo),
      receiveCustomerSheets: Effect.fn("receiveCustomerSheets")(function* (input) {
        const job = yield* findJob(input.woNo);
        const refuse = (message: string) =>
          new InvalidState({ entity: "WorksOrder", key: String(job.woNo), message });
        if (job.status !== "open" && job.status !== "in_progress") {
          return yield* refuse(`job is ${job.status}`);
        }
        if (!job.labourOnly) {
          return yield* refuse(
            "the job doesn't run on the customer's sheets: receive its material on its purchase order",
          );
        }
        yield* references.check("locationCode", "location", input.locationCode);
        const rows = yield* sql`
          INSERT INTO customer_sheet_receipts (wo_no, sheets, description, reference,
                                               location_code, received_on, created_by)
          SELECT ${job.woNo}, ${input.sheets}, ${input.description?.trim() ?? ""},
                 ${input.reference?.trim() ?? ""}, ${input.locationCode ?? null}, d.day,
                 ${yield* actorId}
          FROM (SELECT coalesce(${input.receivedOn ?? null}::date, current_date) AS day) d
          WHERE d.day <= current_date
          RETURNING wo_no AS "woNo"
        `.pipe(Effect.flatMap(decodeRemoved), Effect.orDie);
        if (rows.length === 0) {
          return yield* new ValidationFailed({ message: "The date received can't be after today" });
        }
        return yield* read(job.woNo);
      }),
      removeCustomerSheets: Effect.fn("removeCustomerSheets")(function* ({ id }) {
        const [row] = yield* sql`
          UPDATE customer_sheet_receipts SET removed_at = now(), removed_by = ${yield* actorId}
          WHERE id = ${id} AND removed_at IS NULL
          RETURNING wo_no AS "woNo"
        `.pipe(Effect.flatMap(decodeRemoved), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "CustomerSheetReceipt", key: String(id) });
        return yield* read(row.woNo);
      }),
    };
  }),
).pipe(Layer.provide(References.layer));
