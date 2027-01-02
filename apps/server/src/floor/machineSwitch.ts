import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { rowsAs } from "../shared/rows.ts";
import type { FloorRepo } from "./FloorRepo.ts";

/** Steps that are not a machine: issuing material and booking to stock. */
export const NOT_MACHINES = "('ISM', 'BTS')";

export const nameOf = (alias: string) => `coalesce(nullif(${alias}.name, ''), ${alias}.email)`;

/** The machine and job that row `r` was sent from a tablet for, with `sentFromJoins`. */
export const sentFromColumns = (r: string) => `
  ${r}.machine_code AS "machineCode", m.description AS "machineDescription",
  o.machine_code AS "stepMachineCode", ${r}.job_operation_id AS "operationId",
  ${r}.wo_no AS "woNo", c.name AS "customerName", p.part_no AS "partNo",
  CASE WHEN w.wo_no IS NOT NULL THEN
    coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
  END AS description`;

export const sentFromJoins = (r: string) => `
  JOIN machines m ON m.code = ${r}.machine_code
  LEFT JOIN job_operations o ON o.id = ${r}.job_operation_id
  LEFT JOIN works_orders w ON w.wo_no = ${r}.wo_no
  LEFT JOIN parts p ON p.id = w.part_id
  LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
  LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
  LEFT JOIN sales_orders so ON so.order_no = l.order_no
  LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)`;

/** Something managers turn on line by line: `table` has a row for each line that has it. */
export const machineSwitch = <S extends Schema.Top>(
  sql: SqlClient.SqlClient,
  floor: FloorRepo["Service"],
  table: "sheet_request_machines" | "floor_problem_machines",
  row: S,
) => ({
  isOn: (code: string) =>
    sql`SELECT 1 AS one FROM ${sql(table)} WHERE machine_code = ${code}`.pipe(
      Effect.map((rows) => rows.length > 0),
      Effect.orDie,
    ),

  machines: sql`
    SELECT m.code AS "machineCode", m.description, sm.machine_code IS NOT NULL AS "on",
           sm.turned_on_at AS "turnedOnAt", ${sql.literal(nameOf("u"))} AS "turnedOnByName"
    FROM machines m
    LEFT JOIN ${sql(table)} sm ON sm.machine_code = m.code
    LEFT JOIN auth_user u ON u.id = sm.turned_on_by
    WHERE m.active AND m.code = coalesce(m.planning_resource_code, m.code)
      AND m.code NOT IN ${sql.literal(NOT_MACHINES)}
    ORDER BY m.planning_seq NULLS LAST, m.code
  `.pipe(rowsAs(row)),

  setOn: Effect.fn("machineSwitch.setOn")(function* (machineCode: string, on: boolean) {
    const { code } = yield* floor.line(machineCode);
    const userId = yield* actorId;
    yield* (
      on
        ? sql`
            INSERT INTO ${sql(table)} (machine_code, turned_on_by) VALUES (${code}, ${userId})
            ON CONFLICT (machine_code) DO NOTHING
          `
        : sql`DELETE FROM ${sql(table)} WHERE machine_code = ${code}`
    ).pipe(Effect.orDie);
  }),
});
