import {
  COMMENT_KIND_PERMISSIONS,
  type CommentKind,
  CurrentUser,
  NOTIFICATION_RECORD_PERMISSIONS,
  type Permission,
  permissionsFor,
  ROLES,
  type Role,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { needs } from "../shared/refusals.ts";
import { rowsAs } from "../shared/rows.ts";

/** A member of staff who may be told something. */
const StaffRow = Schema.Struct({
  id: Schema.String,
  email: Schema.String,
  name: Schema.String,
  roles: Schema.Array(Schema.String),
});
export type StaffRow = typeof StaffRow.Type;
export const readStaff = rowsAs(StaffRow);

const isRole = (role: string): role is Role => (ROLES as ReadonlyArray<string>).includes(role);

/** A condition, in SQL, on an `auth_user u`: their account is active and holds `permission`. */
export const activeWith = (permission: Permission) => `(
  EXISTS (SELECT 1 FROM staff_roles sr WHERE sr.user_id = u.id AND sr.role IN (${ROLES.filter(
    (role) => permissionsFor([role]).includes(permission),
  )
    .map((role) => `'${role}'`)
    .join(", ")}))
  AND NOT EXISTS (SELECT 1 FROM staff_disabled sd WHERE sd.user_id = u.id))`;

/** SQL for `staffWhere`'s rows, to read them within another statement. */
export const staffRows = (sql: SqlClient.SqlClient, where: Statement.Fragment) =>
  sql`
    SELECT u.id, u.email, u.name,
           coalesce(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL), '{}') AS roles
    FROM auth_user u
    LEFT JOIN staff_roles r ON r.user_id = u.id
    WHERE ${where}
      AND NOT EXISTS (SELECT 1 FROM staff_disabled d WHERE d.user_id = u.id)
    GROUP BY u.id, u.email, u.name
  `;

/** Staff among `where` (on `auth_user u`) whose account is not disabled, with their roles. */
export const staffWhere = (sql: SqlClient.SqlClient, where: Statement.Fragment) =>
  staffRows(sql, where).pipe(readStaff);

/** Whether staff with `roles`, as the database has them, hold `permission`. */
export const holds = (roles: ReadonlyArray<string>, permission: Permission) =>
  permissionsFor(roles.filter(isRole)).includes(permission);

/** Whether someone's roles open records of `kind`. */
export const canOpen = (
  kind: keyof typeof NOTIFICATION_RECORD_PERMISSIONS,
  staff: Pick<StaffRow, "roles">,
) => holds(staff.roles, NOTIFICATION_RECORD_PERMISSIONS[kind]);

/** Those of `userIds` who may open records of `kind`, by id. */
export const openersAmong = Effect.fnUntraced(function* (
  sql: SqlClient.SqlClient,
  kind: CommentKind,
  userIds: ReadonlyArray<string>,
) {
  const staff = yield* staffWhere(sql, sql`u.id IN ${sql.in([...new Set(userIds)])}`);
  return new Map(staff.filter((s) => canOpen(kind, s)).map((s) => [s.id, s]));
});

/** The signed-in user; fails unless they may open records of `kind`. */
export const mayOpen = (kind: CommentKind) =>
  needs(COMMENT_KIND_PERMISSIONS[kind]).pipe(Effect.andThen(CurrentUser));
