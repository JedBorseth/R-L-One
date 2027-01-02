import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { rowsOf } from "../shared/rows.ts";

const readJobs = rowsOf({ woNo: Schema.Int });

/** The jobs split off job `woNo` that are not cancelled, oldest first (`JobSplits`). */
export const liveSplits = (sql: SqlClient.SqlClient, woNo: number) =>
  sql`
    SELECT wo_no AS "woNo" FROM works_orders
    WHERE split_from_wo_no = ${woNo} AND status <> 'cancelled' ORDER BY wo_no
  `.pipe(
    readJobs,
    Effect.map((rows) => rows.map((row) => row.woNo)),
  );
