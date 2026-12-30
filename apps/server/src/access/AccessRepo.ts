import {
  AccessAuditEntry,
  areOutsideRoles,
  ExpectedStaff,
  isStaffEmail,
  NotFound,
  OUTSIDE_ROLES,
  ROLE_DEFINITIONS,
  ROLES,
  type Role,
  StaffDirectoryEntry,
  StaffMember,
  ValidationFailed,
  withinAccessHours,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { activeWith } from "../notifications/recipients.ts";

const MemberRow = Schema.Struct({
  ...StaffMember.fields,
  hoursFrom: Schema.NullOr(Schema.String),
  hoursUntil: Schema.NullOr(Schema.String),
});
const decodeMembers = Schema.decodeUnknownEffect(Schema.Array(MemberRow));
const decodeDirectory = Schema.decodeUnknownEffect(Schema.Array(StaffDirectoryEntry));
const decodeExpected = Schema.decodeUnknownEffect(Schema.Array(ExpectedStaff));
const decodeAudit = Schema.decodeUnknownEffect(Schema.Array(AccessAuditEntry));
const decodeCount = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ count: Schema.Int })));

/** Someone outside the company holds outside roles and nothing else (`OUTSIDE_ROLES`). */
const outsideRolesOnly = (email: string) =>
  new ValidationFailed({
    message: `${email} is not a company address, so it can only be given: ${OUTSIDE_ROLES.map(
      (role) => ROLE_DEFINITIONS[role].label,
    ).join(", ")}.`,
  });

const inCatalogueOrder = (roles: ReadonlyArray<Role>) => ROLES.filter((r) => roles.includes(r));

export interface ListAccessAuditInput {
  readonly userId?: string;
  readonly limit?: number;
}

/**
 * Staff roles and the disabled list (`staff_roles`, `staff_disabled`), with every change
 * written to `staff_access_audit`. `actorId` is the admin making the change. Roles for people
 * who have not signed in yet wait in `expected_staff_roles`, and are logged when they do.
 */
export class AccessRepo extends Context.Service<
  AccessRepo,
  {
    readonly list: Effect.Effect<ReadonlyArray<StaffMember>>;
    readonly directory: Effect.Effect<ReadonlyArray<StaffDirectoryEntry>>;
    readonly setRoles: (
      actorId: string,
      userId: string,
      roles: ReadonlyArray<Role>,
      seen?: ReadonlyArray<Role>,
    ) => Effect.Effect<StaffMember, NotFound | ValidationFailed>;
    readonly listExpected: Effect.Effect<ReadonlyArray<ExpectedStaff>>;
    readonly setExpectedRoles: (
      actorId: string,
      email: string,
      roles: ReadonlyArray<Role>,
      seen?: ReadonlyArray<Role>,
    ) => Effect.Effect<void, ValidationFailed>;
    readonly setDisabled: (
      actorId: string,
      userId: string,
      disabled: boolean,
    ) => Effect.Effect<StaffMember, NotFound | ValidationFailed>;
    readonly audit: (input: ListAccessAuditInput) => Effect.Effect<ReadonlyArray<AccessAuditEntry>>;
  }
>()("rl-one/AccessRepo") {
  static readonly layer = Layer.effect(
    AccessRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const members = (userId: string | undefined) =>
        sql`
        SELECT
          u.id, u.email, u.name, u.created_at AS "createdAt",
          COALESCE(
            (SELECT array_agg(r.role) FROM staff_roles r WHERE r.user_id = u.id), '{}'
          ) AS roles,
          CASE
            WHEN d.user_id IS NOT NULL THEN 'disabled'
            WHEN EXISTS (SELECT 1 FROM staff_roles r WHERE r.user_id = u.id) THEN 'active'
            ELSE 'pending'
          END AS status,
          to_char(p.access_from, 'HH24:MI') AS "hoursFrom",
          to_char(p.access_until, 'HH24:MI') AS "hoursUntil",
          (SELECT max(s.updated_at) FROM auth_session s WHERE s.user_id = u.id) AS "lastSeenAt",
          (SELECT count(*)::int FROM auth_session s
            WHERE s.user_id = u.id AND s.expires_at > now()) AS "activeSessions"
        FROM auth_user u
        LEFT JOIN staff_disabled d ON d.user_id = u.id
        LEFT JOIN staff_preferences p ON p.user_id = u.id
        WHERE ${userId === undefined ? sql`true` : sql`u.id = ${userId}`}
        ORDER BY
          CASE WHEN d.user_id IS NOT NULL THEN 2
               WHEN EXISTS (SELECT 1 FROM staff_roles r WHERE r.user_id = u.id) THEN 1
               ELSE 0 END,
          lower(u.name), u.email
      `.pipe(
          Effect.flatMap(decodeMembers),
          Effect.map((rows) => {
            const now = new Date();
            return rows.map(({ hoursFrom: from, hoursUntil: until, ...m }) => {
              const hours = from !== null && until !== null ? { from, until } : null;
              // Locked out by their hours for now, as the sign-in check says (`resolveAccess`).
              const status =
                m.status === "active" && !withinAccessHours(hours, now) ? "restricted" : m.status;
              return new StaffMember({ ...m, status, roles: inCatalogueOrder(m.roles) });
            });
          }),
          Effect.orDie,
        );

      const directory = sql`
        SELECT u.email, u.name, ${sql.literal(activeWith("quotes.approve"))} AS "approvesQuotes",
               p.rep_code AS "repCode"
        FROM auth_user u
        LEFT JOIN staff_preferences p ON p.user_id = u.id
        WHERE NOT EXISTS (SELECT 1 FROM staff_disabled d WHERE d.user_id = u.id)
        ORDER BY lower(u.name), u.email
      `.pipe(Effect.flatMap(decodeDirectory), Effect.orDie);

      const find = (userId: string) =>
        members(userId).pipe(
          Effect.flatMap((rows) =>
            rows[0] === undefined
              ? Effect.fail(new NotFound({ entity: "user", key: userId }))
              : Effect.succeed(rows[0]),
          ),
        );

      /** Active admins other than `userId`: someone must be left to manage users. */
      const otherActiveAdmins = (userId: string) =>
        sql`
          SELECT count(*)::int AS count FROM staff_roles r
          WHERE r.role = 'admin' AND r.user_id <> ${userId}
            AND NOT EXISTS (SELECT 1 FROM staff_disabled d WHERE d.user_id = r.user_id)
        `.pipe(
          Effect.flatMap(decodeCount),
          Effect.map((rows) => rows[0]?.count ?? 0),
          Effect.orDie,
        );

      const keepAnAdmin = (userId: string) =>
        otherActiveAdmins(userId).pipe(
          Effect.flatMap((n) =>
            n > 0
              ? Effect.void
              : Effect.fail(
                  new ValidationFailed({
                    message:
                      "RL One needs at least one active admin. Make someone else an admin first.",
                  }),
                ),
          ),
        );

      const setRoles = Effect.fn("AccessRepo.setRoles")(
        function* (
          actorId: string,
          userId: string,
          roles: ReadonlyArray<Role>,
          seen?: ReadonlyArray<Role>,
        ) {
          const before = yield* find(userId);
          // Another admin may have changed the roles since the form opened: theirs stay.
          const wanted = new Set(
            seen === undefined
              ? roles
              : ROLES.filter((r) =>
                  seen.includes(r) === roles.includes(r)
                    ? before.roles.includes(r)
                    : roles.includes(r),
                ),
          );
          const added = ROLES.filter((r) => wanted.has(r) && !before.roles.includes(r));
          const removed = before.roles.filter((r) => !wanted.has(r));
          if (!isStaffEmail(before.email) && !areOutsideRoles(added)) {
            return yield* outsideRolesOnly(before.email);
          }
          if (removed.includes("admin")) {
            if (userId === actorId) {
              return yield* new ValidationFailed({
                message: "You can't remove your own admin role.",
              });
            }
            yield* keepAnAdmin(userId);
          }
          for (const role of removed) {
            yield* sql`DELETE FROM staff_roles WHERE user_id = ${userId} AND role = ${role}`;
            yield* sql`
              INSERT INTO staff_access_audit (actor_id, user_id, action, role)
              VALUES (${actorId}, ${userId}, 'revoke', ${role})
            `;
          }
          for (const role of added) {
            yield* sql`
              INSERT INTO staff_roles (user_id, role, granted_by)
              VALUES (${userId}, ${role}, ${actorId})
              ON CONFLICT DO NOTHING
            `;
            yield* sql`
              INSERT INTO staff_access_audit (actor_id, user_id, action, role)
              VALUES (${actorId}, ${userId}, 'grant', ${role})
            `;
          }
          return yield* find(userId);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const listExpected = sql`
        SELECT email, array_agg(role) AS roles FROM expected_staff_roles
        GROUP BY email ORDER BY email
      `.pipe(
        Effect.flatMap(decodeExpected),
        Effect.map((rows) =>
          rows.map((e) => new ExpectedStaff({ ...e, roles: inCatalogueOrder(e.roles) })),
        ),
        Effect.orDie,
      );

      const setExpectedRoles = Effect.fn("AccessRepo.setExpectedRoles")(
        function* (
          actorId: string,
          email: string,
          roles: ReadonlyArray<Role>,
          seen?: ReadonlyArray<Role>,
        ) {
          if (!isStaffEmail(email) && !areOutsideRoles(roles)) {
            return yield* outsideRolesOnly(email);
          }
          const known = yield* sql`SELECT 1 FROM auth_user WHERE email = ${email}`;
          if (known.length > 0 && roles.length > 0) {
            return yield* new ValidationFailed({
              message: `${email} has already signed in. Edit their roles in the Users list.`,
            });
          }
          const removed = yield* sql<{ role: Role }>`
            DELETE FROM expected_staff_roles WHERE email = ${email} RETURNING role
          `;
          const now = inCatalogueOrder(removed.map((r) => r.role)).join();
          // The same save again, after its answer was lost, is not a clash.
          if (
            seen !== undefined &&
            now !== inCatalogueOrder(seen).join() &&
            now !== inCatalogueOrder(roles).join()
          ) {
            return yield* new ValidationFailed({
              message:
                seen.length === 0
                  ? `${email} is already on the list. Edit their roles there.`
                  : `Someone else has changed the roles for ${email}. Close this and open it again.`,
            });
          }
          for (const role of new Set(roles)) {
            yield* sql`
              INSERT INTO expected_staff_roles (email, role, granted_by)
              VALUES (${email}, ${role}, ${actorId})
            `;
          }
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const setDisabled = Effect.fn("AccessRepo.setDisabled")(
        function* (actorId: string, userId: string, disabled: boolean) {
          const before = yield* find(userId);
          if (disabled === (before.status === "disabled")) return before;
          if (disabled) {
            if (userId === actorId) {
              return yield* new ValidationFailed({ message: "You can't disable yourself." });
            }
            if (before.roles.includes("admin")) yield* keepAnAdmin(userId);
            yield* sql`
              INSERT INTO staff_disabled (user_id, disabled_by) VALUES (${userId}, ${actorId})
            `;
            // Sign them out everywhere. Their next call is refused regardless: the /rpc proxy
            // reads staff_disabled on every request.
            yield* sql`DELETE FROM auth_session WHERE user_id = ${userId}`;
          } else {
            yield* sql`DELETE FROM staff_disabled WHERE user_id = ${userId}`;
          }
          // Disconnect Claude. On enabling too, for a connection that was refreshing as they were
          // disabled: they connect again.
          yield* sql`DELETE FROM auth_oauth_refresh_token WHERE user_id = ${userId}`;
          yield* sql`DELETE FROM auth_oauth_access_token WHERE user_id = ${userId}`;
          yield* sql`
            INSERT INTO staff_access_audit (actor_id, user_id, action)
            VALUES (${actorId}, ${userId}, ${disabled ? "disable" : "enable"})
          `;
          return yield* find(userId);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const audit = Effect.fn("AccessRepo.audit")(function* (input: ListAccessAuditInput) {
        const limit = Math.min(input.limit ?? 200, 500);
        return yield* sql`
          SELECT a.id::int AS id, a.at, a.action, a.role, a.user_id AS "userId",
                 u.name AS "userName", u.email AS "userEmail", said_by(actor.name, a.via_ai) AS "actorName"
          FROM staff_access_audit a
          JOIN auth_user u ON u.id = a.user_id
          LEFT JOIN auth_user actor ON actor.id = a.actor_id
          WHERE ${input.userId === undefined ? sql`true` : sql`a.user_id = ${input.userId}`}
          ORDER BY a.at DESC, a.id DESC
          LIMIT ${limit}
        `.pipe(Effect.flatMap(decodeAudit), Effect.orDie);
      });

      return {
        list: members(undefined),
        directory,
        setRoles,
        listExpected,
        setExpectedRoles,
        setDisabled,
        audit,
      };
    }),
  );
}
