import { CustomerSheetReceipt, CustomerSheetRpcs, JobCustomerSheets } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { atOnce } from "../shared/atOnce.ts";
import { References } from "../shared/References.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";

const readJobs = rowsOf({ woNo: Schema.Int, status: Schema.String, labourOnly: Schema.Boolean });
const readReceipts = rowsAs(CustomerSheetReceipt);
const readRemoved = rowsOf({ woNo: Schema.Int });

/** A customer's own sheets for a labour-only job: received against it, never into stock. */
export const CustomerSheetHandlers = CustomerSheetRpcs.toLayer(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const references = yield* References;

    const findJob = Effect.fn("customerSheets.job")(function* (woNo: number) {
      const job = yield* sql`
        SELECT w.wo_no AS "woNo", w.status,
               (v.id IS NOT NULL AND NOT v.bought_in AND v.stock_board_part_id IS NULL
                AND v.supplier_material_id IS NULL
                AND NOT EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no))
                 AS "labourOnly"
        FROM works_orders w
        JOIN parts p ON p.id = w.part_id
        LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
        WHERE w.wo_no = ${woNo}
      `.pipe(readJobs, oneOr(notFound("WorksOrder", woNo)));
      return job;
    });

    const read = Effect.fn("customerSheets.read")(function* (woNo: number) {
      const [job, receipts] = yield* atOnce([
        findJob(woNo),
        sql`
          SELECT r.id, r.sheets, r.description, r.reference, r.location_code AS "locationCode",
                 r.received_on::text AS "receivedOn",
                 (SELECT u.name FROM auth_user u WHERE u.id = r.created_by) AS "createdByName"
          FROM customer_sheet_receipts r
          WHERE r.wo_no = ${woNo} AND r.removed_at IS NULL
          ORDER BY r.received_on, r.id
        `.pipe(readReceipts),
      ]);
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
        const refuse = (message: string) => invalidState("WorksOrder", job.woNo, message);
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
        `.pipe(readRemoved);
        if (rows.length === 0) {
          return yield* invalid("The date received can't be after today");
        }
        return yield* read(job.woNo);
      }),
      removeCustomerSheets: Effect.fn("removeCustomerSheets")(function* ({ id }) {
        const row = yield* sql`
          UPDATE customer_sheet_receipts SET removed_at = now(), removed_by = ${yield* actorId}
          WHERE id = ${id} AND removed_at IS NULL
          RETURNING wo_no AS "woNo"
        `.pipe(readRemoved, oneOr(notFound("CustomerSheetReceipt", id)));
        return yield* read(row.woNo);
      }),
    };
  }),
).pipe(Layer.provide(References.layer));
