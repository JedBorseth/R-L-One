import { describe, expect } from "@effect/vitest";
import {
  canCall,
  OUTSIDE_ROLES,
  OUTSIDE_RPCS,
  type Permission,
  permissionsFor,
  plantTimeOfDay,
  ROLES,
  type Role,
  RPC_PERMISSIONS,
  type RpcName,
  resolveAccess,
  STAFF_USER_HEADER,
  type StaffUser,
  staffUserWithRoles,
  withinAccessHours,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcClient } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { fixtures, layer, refusedAs, rpc, SqlLive, sql, zz } from "./support.ts";

/** A fresh made-up member of staff with an `auth_user` row and the given roles. */
const makeUser = (roles: ReadonlyArray<Role>) =>
  Effect.gen(function* () {
    const tag = zz("U").toLowerCase();
    const user = staffUserWithRoles(
      { id: `zz-${tag}`, email: `zz-${tag}@rlpackaging.ca`, name: `ZZ ${tag}` },
      roles,
    );
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified)
      VALUES (${user.id}, ${user.name}, ${user.email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${user.id}, ${role})`;
    }
    return user;
  }).pipe(Effect.orDie);

/** Runs calls as `user`, the way the website's `/rpc` proxy sends them. */
const as = (user: StaffUser) =>
  RpcClient.withHeaders({ [STAFF_USER_HEADER]: JSON.stringify(user) });

layer(RpcHandlers.pipe(Layer.provideMerge(SqlLive)))("roles and permissions", (it) => {
  describe("enforcement", () => {
    it("keeps quotes, prices and costs to the office", () => {
      const holding = (permission: Permission) =>
        ROLES.filter((r) => permissionsFor([r]).includes(permission));
      for (const role of ["shopfloor", "warehouse", "driver", "designer"] as const) {
        for (const permission of ["quotes.view", "prices.view", "costs.view"] as const) {
          expect(holding(permission), `${role} ${permission}`).not.toContain(role);
        }
      }
      // Someone outside the company sees the design requests we send them: no more.
      expect(permissionsFor(OUTSIDE_ROLES)).toEqual(["designs.view", "designs.draw"]);
      // An account's credit terms are accounting's; the rates quotes are priced from, quoting's.
      expect(holding("credit.edit")).toEqual(["admin", "manager", "accounts"]);
      expect(holding("rates.edit")).toEqual(["admin", "manager", "estimating"]);
    });

    // What anybody signed in may read is our suppliers, staff and rates: not for outsiders. An RPC
    // that joins this list is one somebody outside the company can call.
    it("leaves someone outside the company the design requests and nothing else", () => {
      const outside = permissionsFor(OUTSIDE_ROLES);
      const may = (Object.keys(RPC_PERMISSIONS) as Array<RpcName>).filter((r) =>
        canCall(outside, r),
      );
      const requests = ["getDesignRequest", "moveDesignRequest", "pageDesignRequests"];
      expect(may.sort()).toEqual([...OUTSIDE_RPCS, ...requests].sort());
      // A colleague who also draws keeps what every member of staff may read.
      expect(canCall(permissionsFor(["designer", "shopfloor"]), "listStaffDirectory")).toBe(true);
    });
  });

  describe("managing users", () => {
    it("lists colleagues' names and emails to any role, without disabled users", function* () {
      const admin = yield* makeUser(["admin"]);
      const floor = yield* makeUser(["shopfloor"]);
      const leaver = yield* makeUser(["sales"]);
      const entry = (u: StaffUser) => ({
        email: u.email,
        name: u.name,
        approvesQuotes: u.can("quotes.approve"),
        repCode: null,
      });

      const before = yield* rpc.listStaffDirectory().pipe(as(floor));
      expect(before.map((m) => ({ ...m }))).toEqual(
        expect.arrayContaining([entry(admin), entry(floor), entry(leaver)]),
      );

      yield* rpc.setStaffDisabled({ userId: leaver.id, disabled: true }).pipe(as(admin));
      const after = yield* rpc.listStaffDirectory().pipe(as(floor));
      expect(after.some((m) => m.email === leaver.email)).toBe(false);
      expect(after.some((m) => m.email === floor.email)).toBe(true);

      const pending = yield* makeUser([]);
      yield* rpc.listStaffDirectory().pipe(as(pending), refusedAs("Forbidden"));
    });

    it("grants and revokes roles, logging each change", function* () {
      const admin = yield* makeUser(["admin"]);
      const user = yield* makeUser([]);

      const listed = yield* rpc.listStaffMembers().pipe(as(admin));
      expect(listed.find((m) => m.id === user.id)?.status).toBe("pending");

      const granted = yield* rpc
        .setStaffRoles({ userId: user.id, roles: ["sales", "accounts"] })
        .pipe(as(admin));
      expect(granted.roles).toEqual(["sales", "accounts"]);
      expect(granted.status).toBe("active");

      const changed = yield* rpc
        .setStaffRoles({ userId: user.id, roles: ["accounts", "readonly"] })
        .pipe(as(admin));
      expect(changed.roles).toEqual(["accounts", "readonly"]);

      const audit = yield* rpc.listAccessAudit({ userId: user.id }).pipe(as(admin));
      expect(audit.map((a) => [a.action, a.role]).sort()).toEqual(
        [
          ["grant", "accounts"],
          ["grant", "readonly"],
          ["grant", "sales"],
          ["revoke", "sales"],
        ].sort(),
      );
      expect(audit.every((a) => a.actorName === admin.name)).toBe(true);
    });

    it("keeps roles for people who haven't signed in yet", function* () {
      const admin = yield* makeUser(["admin"]);
      const email = `zz-${zz("E").toLowerCase()}@rlpackaging.ca`;
      const rolesOf = rpc.listExpectedStaff().pipe(
        as(admin),
        Effect.map((people) => people.find((p) => p.email === email)?.roles),
      );

      yield* rpc.setExpectedStaffRoles({ email, roles: ["shopfloor", "sales"] }).pipe(as(admin));
      expect(yield* rolesOf).toEqual(["sales", "shopfloor"]);
      yield* rpc.setExpectedStaffRoles({ email, roles: ["driver"] }).pipe(as(admin));
      expect(yield* rolesOf).toEqual(["driver"]);
      yield* rpc.setExpectedStaffRoles({ email, roles: [] }).pipe(as(admin));
      expect(yield* rolesOf).toBeUndefined();

      // Two people adding the same address: the second is told, and changes nothing.
      yield* rpc.setExpectedStaffRoles({ email, roles: ["sales"], seen: [] }).pipe(as(admin));
      yield* rpc
        .setExpectedStaffRoles({ email, roles: ["driver"], seen: [] })
        .pipe(as(admin), refusedAs("ValidationFailed"));
      expect(yield* rolesOf).toEqual(["sales"]);

      // Someone who has signed in has roles of their own to edit.
      const known = yield* makeUser([]);
      yield* rpc
        .setExpectedStaffRoles({ email: known.email, roles: ["sales"] })
        .pipe(as(admin), refusedAs("ValidationFailed"));

      const manager = yield* makeUser(["manager"]);
      yield* rpc
        .setExpectedStaffRoles({ email, roles: ["admin"] })
        .pipe(as(manager), refusedAs("Forbidden", { permission: "users.manage" }));
    });

    it("gives an address outside the company an outside role and no other", function* () {
      const sql = yield* SqlClient.SqlClient;
      const admin = yield* makeUser(["admin"]);
      const tag = zz("O").toLowerCase();
      const email = `zz-${tag}@zz-outside.example`;

      yield* rpc
        .setExpectedStaffRoles({ email, roles: ["designer", "readonly"] })
        .pipe(as(admin), refusedAs("ValidationFailed"));
      yield* rpc.setExpectedStaffRoles({ email, roles: ["designer"] }).pipe(as(admin));
      // The database draws the same line, whatever writes to it.
      yield* sql
        .withTransaction(
          sql`INSERT INTO expected_staff_roles (email, role) VALUES (${email}, 'sales')`,
        )
        .pipe(Effect.flip);
      expect(
        (yield* rpc.listExpectedStaff().pipe(as(admin))).find((p) => p.email === email)?.roles,
      ).toEqual(["designer"]);

      // Only a listed address gets an account: the database refuses any other.
      const account = (address: string) => sql`
          INSERT INTO auth_user (id, name, email, email_verified)
          VALUES (${`zz-${address}`}, ${`ZZ ${tag}`}, ${address}, true)
        `;
      yield* sql.withTransaction(account(`zz-x${tag}@zz-outside.example`)).pipe(Effect.flip);
      yield* account(email);
      const id = `zz-${email}`;
      yield* sql`DELETE FROM expected_staff_roles WHERE email = ${email}`;

      // Once they have signed in, the same holds for the roles in the Users list.
      yield* rpc
        .setStaffRoles({ userId: id, roles: ["designer", "readonly"] })
        .pipe(as(admin), refusedAs("ValidationFailed"));
      const granted = yield* rpc.setStaffRoles({ userId: id, roles: ["designer"] }).pipe(as(admin));
      expect(granted.roles).toEqual(["designer"]);
      // A company address may hold it too, beside its own roles.
      const staff = yield* makeUser(["sales"]);
      const both = yield* rpc
        .setStaffRoles({ userId: staff.id, roles: ["sales", "designer"] })
        .pipe(as(admin));
      expect(both.roles).toEqual(["sales", "designer"]);
    });

    it("disables a user, ending their sessions and Claude, then enables them", function* () {
      const sql = yield* SqlClient.SqlClient;
      const admin = yield* makeUser(["admin"]);
      const user = yield* makeUser(["sales"]);
      yield* sql`
            INSERT INTO auth_session (id, expires_at, token, updated_at, user_id)
            VALUES (${`${user.id}-s`}, now() + interval '1 day', ${`${user.id}-t`}, now(), ${user.id})
          `;
      const other = yield* makeUser(["sales"]);
      yield* sql`
            INSERT INTO auth_oauth_client (id, client_id, redirect_uris, created_at, updated_at)
            VALUES (${`${user.id}-c`}, ${`${user.id}-c`}, '[]', now(), now())
          `;
      for (const { id } of [user, other]) {
        yield* sql`
              INSERT INTO auth_oauth_refresh_token
                (id, token, client_id, user_id, expires_at, created_at, scopes)
              VALUES (${`${id}-r`}, ${`${id}-r`}, ${`${user.id}-c`}, ${id},
                now() + interval '1 day', now(), '[]')
            `;
      }
      const connections = sql<{ id: string }>`
            SELECT user_id AS id FROM auth_oauth_refresh_token
            WHERE user_id IN ${sql.in([user.id, other.id])}
          `.pipe(Effect.map((rows) => rows.map((r) => r.id)));
      expect(yield* connections).toHaveLength(2);
      const before = yield* rpc.listStaffMembers().pipe(as(admin));
      expect(before.find((m) => m.id === user.id)?.activeSessions).toBe(1);

      const disabled = yield* rpc
        .setStaffDisabled({ userId: user.id, disabled: true })
        .pipe(as(admin));
      expect(disabled.status).toBe("disabled");
      expect(disabled.activeSessions).toBe(0);
      expect(disabled.roles).toEqual(["sales"]);
      expect(yield* connections).toEqual([other.id]);

      const enabled = yield* rpc
        .setStaffDisabled({ userId: user.id, disabled: false })
        .pipe(as(admin));
      expect(enabled.status).toBe("active");

      const audit = yield* rpc.listAccessAudit({ userId: user.id }).pipe(as(admin));
      expect(audit.map((a) => a.action)).toEqual(["enable", "disable"]);
    });

    it("won't let an admin lock themselves out", function* () {
      const admin = yield* makeUser(["admin"]);

      yield* rpc
        .setStaffRoles({ userId: admin.id, roles: ["manager"] })
        .pipe(as(admin), refusedAs("ValidationFailed"));

      yield* rpc
        .setStaffDisabled({ userId: admin.id, disabled: true })
        .pipe(as(admin), refusedAs("ValidationFailed"));
    });

    it("keeps each user's preferences and access hours", function* () {
      const admin = yield* makeUser(["admin"]);
      const user = yield* makeUser(["sales"]);
      const location = yield* fixtures.referenceCode("location", zz("L"));

      const defaults = yield* rpc.getStaffPreferences({ userId: user.id }).pipe(as(admin));
      expect(defaults).toMatchObject({
        defaultLocationCode: null,
        printImmediately: false,
        listPageSize: null,
        accessHours: null,
      });

      const saved = yield* rpc
        .setStaffPreferences({
          userId: user.id,
          defaultLocationCode: location,
          printImmediately: true,
          listPageSize: 50,
          accessHours: { from: "22:00", until: "06:30" },
        })
        .pipe(as(admin));
      expect(saved).toMatchObject({
        defaultLocationCode: location,
        printImmediately: true,
        listPageSize: 50,
        accessHours: { from: "22:00", until: "06:30" },
      });
      // The user reads their own; only admins read or change anyone's.
      const mine = yield* rpc.getMyPreferences().pipe(as(user));
      expect(mine).toMatchObject({ printImmediately: true, listPageSize: 50 });
      // Saving without a page size keeps it.
      const kept = yield* rpc
        .setStaffPreferences({
          userId: user.id,
          defaultLocationCode: location,
          printImmediately: false,
          accessHours: { from: "22:00", until: "06:30" },
        })
        .pipe(as(admin));
      expect(kept.listPageSize).toBe(50);

      // Which sales rep they are: kept when left out, cleared with null.
      const rep = yield* fixtures.referenceCode("rep", zz("R"));
      const base = {
        userId: user.id,
        defaultLocationCode: location,
        printImmediately: false,
        accessHours: { from: "22:00", until: "06:30" },
      };
      const asRep = yield* rpc.setStaffPreferences({ ...base, repCode: rep }).pipe(as(admin));
      expect(asRep.repCode).toBe(rep);
      expect((yield* rpc.getMyPreferences().pipe(as(user))).repCode).toBe(rep);
      expect((yield* rpc.setStaffPreferences(base).pipe(as(admin))).repCode).toBe(rep);
      yield* rpc
        .setStaffPreferences({ ...base, repCode: "ZZNOREP" })
        .pipe(as(admin), refusedAs("UnknownReference", { field: "repCode" }));
      expect(
        (yield* rpc.setStaffPreferences({ ...base, repCode: null }).pipe(as(admin))).repCode,
      ).toBeNull();
      yield* rpc
        .getStaffPreferences({ userId: admin.id })
        .pipe(as(user), refusedAs("Forbidden", { permission: "users.manage" }));

      const failures = yield* Effect.all(
        [
          rpc.setStaffPreferences({
            userId: user.id,
            defaultLocationCode: "ZZNOWHERE",
            printImmediately: false,
            accessHours: null,
          }),
          // Nobody locks themselves out.
          rpc.setStaffPreferences({
            userId: admin.id,
            defaultLocationCode: null,
            printImmediately: false,
            accessHours: { from: "08:00", until: "16:00" },
          }),
          rpc.setStaffPreferences({
            userId: "zz-no-such-user",
            defaultLocationCode: null,
            printImmediately: false,
            accessHours: null,
          }),
        ].map((call) => call.pipe(as(admin), Effect.flip)),
      );
      expect(failures.map((e) => e._tag)).toEqual([
        "UnknownReference",
        "ValidationFailed",
        "NotFound",
      ]);

      // An admin may change their own other preferences.
      const own = yield* rpc
        .setStaffPreferences({
          userId: admin.id,
          defaultLocationCode: null,
          printImmediately: true,
          accessHours: null,
        })
        .pipe(as(admin));
      expect(own.printImmediately).toBe(true);
    });

    it("keeps each person's own dashboard layouts, and puts the default back", function* () {
      const admin = yield* makeUser(["admin"]);
      const user = yield* makeUser(["readonly"]);
      expect((yield* rpc.getMyPreferences().pipe(as(user))).dashboards).toEqual([]);

      // Any signed-in role arranges their own; repeats are dropped.
      yield* rpc
        .setMyDashboard({ dashboard: "sales", panels: ["readyToSend", "queues", "queues"] })
        .pipe(as(user));
      const both = yield* rpc.setMyDashboard({ dashboard: "overview", panels: [] }).pipe(as(user));
      expect(both.dashboards).toEqual([
        { dashboard: "sales", panels: ["readyToSend", "queues"] },
        { dashboard: "overview", panels: [] },
      ]);

      // An admin's later change to the rest keeps them; reset forgets one dashboard.
      yield* rpc
        .setStaffPreferences({
          userId: user.id,
          defaultLocationCode: null,
          printImmediately: true,
          accessHours: null,
        })
        .pipe(as(admin));
      const reset = yield* rpc.setMyDashboard({ dashboard: "sales", panels: null }).pipe(as(user));
      expect(reset).toMatchObject({
        printImmediately: true,
        dashboards: [{ dashboard: "overview", panels: [] }],
      });
      // Nobody else's changes.
      expect((yield* rpc.getMyPreferences().pipe(as(admin))).dashboards).toEqual([]);
    });

    it("turns compact view off only for whoever asked", function* () {
      const admin = yield* makeUser(["admin"]);
      const user = yield* makeUser(["readonly"]);
      const compact = (who: typeof user) =>
        rpc.getMyPreferences().pipe(
          as(who),
          Effect.map((p) => p.compactView),
        );
      // On for everyone to start with.
      expect(yield* compact(user)).toBe(true);

      // Any signed-in role sets their own. There is no way to name someone else: a user id
      // sent along is ignored.
      const forAdmin = { compact: false, userId: admin.id };
      expect((yield* rpc.setCompactView(forAdmin).pipe(as(user))).compactView).toBe(false);
      expect(yield* compact(user)).toBe(false);
      expect(yield* compact(admin)).toBe(true);

      // An admin's change to the rest of their preferences keeps it.
      const after = yield* rpc
        .setStaffPreferences({
          userId: user.id,
          defaultLocationCode: null,
          printImmediately: true,
          accessHours: null,
        })
        .pipe(as(admin));
      expect(after).toMatchObject({ printImmediately: true, compactView: false });

      yield* rpc.setCompactView({ compact: true }).pipe(as(user));
      expect(yield* compact(user)).toBe(true);
    });

    it("adds and removes only the roles ticked or unticked since the form opened", function* () {
      const admin = yield* makeUser(["admin"]);
      const user = yield* makeUser(["sales"]);
      const seen = ["sales"] as const;
      yield* rpc
        .setStaffRoles({ userId: user.id, roles: ["sales", "estimating"], seen })
        .pipe(as(admin));
      const both = yield* rpc
        .setStaffRoles({ userId: user.id, roles: ["sales", "purchasing"], seen })
        .pipe(as(admin));
      expect(both.roles.toSorted()).toEqual(["estimating", "purchasing", "sales"]);
    });

    it("lists a user outside their access hours as restricted", function* () {
      const admin = yield* makeUser(["admin"]);
      const user = yield* makeUser(["sales"]);
      // An hour that starts six hours from now, in Vancouver, whenever this runs.
      const hour = (add: number) => plantTimeOfDay(new Date(Date.now() + add * 3_600_000));
      yield* rpc
        .setStaffPreferences({
          userId: user.id,
          defaultLocationCode: null,
          printImmediately: false,
          listPageSize: null,
          accessHours: { from: hour(6), until: hour(7) },
        })
        .pipe(as(admin));
      const members = yield* rpc.listStaffMembers().pipe(as(admin));
      expect(members.find((m) => m.id === user.id)?.status).toBe("restricted");
    });

    it("refuses a user outside their access hours", () => {
      // 15:00 and 23:00 in Vancouver (PST, UTC-8) on a winter day.
      const afternoon = new Date("2026-12-15T23:00:00Z");
      const night = new Date("2026-12-16T07:00:00Z");
      const day = { from: "07:00", until: "17:00" };
      const nightShift = { from: "22:00", until: "06:00" };
      expect(withinAccessHours(null, afternoon)).toBe(true);
      expect(withinAccessHours(day, afternoon)).toBe(true);
      expect(withinAccessHours(day, night)).toBe(false);
      expect(withinAccessHours(nightShift, night)).toBe(true);
      expect(withinAccessHours(nightShift, afternoon)).toBe(false);
      expect(withinAccessHours({ from: "07:00", until: "15:00" }, afternoon)).toBe(false);

      const outside = resolveAccess({ roles: ["sales"], disabled: false, outsideHours: day });
      expect(outside).toMatchObject({ status: "restricted", permissions: [], accessHours: day });
      expect(resolveAccess({ roles: ["sales"], disabled: false }).status).toBe("active");
    });

    it("keeps at least one active admin", function* () {
      const sql = yield* SqlClient.SqlClient;
      const actor = yield* makeUser(["admin"]);
      const other = yield* makeUser(["admin"]);

      // Inside a transaction that is rolled back: leave `other` the only admin, then
      // have `actor` (now an admin by header only) try to demote them.
      yield* Effect.gen(function* () {
        yield* sql`DELETE FROM staff_roles WHERE role = 'admin' AND user_id <> ${other.id}`;
        const failed = yield* rpc
          .setStaffRoles({ userId: other.id, roles: [] })
          .pipe(as(actor), Effect.flip);
        return yield* Effect.fail(failed);
      }).pipe(sql.withTransaction, refusedAs("ValidationFailed"));

      const after = yield* rpc.listStaffMembers().pipe(as(actor));
      expect(after.find((m) => m.id === other.id)?.roles).toEqual(["admin"]);
    });
  });
});
