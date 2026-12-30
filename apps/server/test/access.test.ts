import { describe, expect, layer } from "@effect/vitest";
import {
  OUTSIDE_ROLES,
  type Permission,
  permissionsFor,
  plantTimeOfDay,
  RlOneRpcs,
  ROLES,
  type Role,
  resolveAccess,
  STAFF_USER_HEADER,
  type StaffUser,
  staffUserWithRoles,
  withinAccessHours,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcClient, RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { fixtures, SqlLive, zz } from "./support.ts";

/** A fresh made-up member of staff with an `auth_user` row and the given roles. */
const makeUser = (roles: ReadonlyArray<Role>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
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
    it("keeps customer contact details from the shop floor and the outside designer alone", () => {
      // The plant owner's rule: operators see customer names, not their contact details. Nor
      // does someone outside the company.
      const without = ROLES.filter((r) => !permissionsFor([r]).includes("contacts.view"));
      expect(without).toEqual(["shopfloor", "designer"]);
    });

    it("keeps quotes, prices and costs to the office", () => {
      const holding = (permission: Permission) =>
        ROLES.filter((r) => permissionsFor([r]).includes(permission));
      for (const role of ["shopfloor", "warehouse", "driver", "designer"] as const) {
        for (const permission of ["quotes.view", "prices.view", "costs.view"] as const) {
          expect(holding(permission), `${role} ${permission}`).not.toContain(role);
        }
      }
      // Someone outside the company sees items and keeps dies, plates and drawings: no more.
      expect(permissionsFor(OUTSIDE_ROLES)).toEqual([
        "estimating.view",
        "tooling.view",
        "tooling.edit",
      ]);
      // An account's credit terms are accounting's; the rates quotes are priced from, quoting's.
      expect(holding("credit.edit")).toEqual(["admin", "manager", "accounts"]);
      expect(holding("rates.edit")).toEqual(["admin", "manager", "estimating"]);
    });

    it.effect("lets a role call what it grants and refuses the rest", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const floor = yield* makeUser(["shopfloor"]);

        // Lookups every active user may read, and the shop floor's own area.
        yield* client.listReferenceCodes({ kind: "unit" }).pipe(as(floor));
        yield* client.listWorksOrders({}).pipe(as(floor));

        const edit = yield* client
          .createCustomer({ code: zz("C") as never, name: "ZZ Nope" })
          .pipe(as(floor), Effect.flip);
        expect(edit).toMatchObject({ _tag: "Forbidden", permission: "sales.edit" });

        const users = yield* client.listStaffMembers().pipe(as(floor), Effect.flip);
        expect(users).toMatchObject({ _tag: "Forbidden", permission: "users.manage" });
      }),
    );
  });

  describe("managing users", () => {
    it.effect("lists colleagues' names and emails to any role, without disabled users", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const admin = yield* makeUser(["admin"]);
        const floor = yield* makeUser(["shopfloor"]);
        const leaver = yield* makeUser(["sales"]);
        const entry = (u: StaffUser) => ({
          email: u.email,
          name: u.name,
          approvesQuotes: u.can("quotes.approve"),
          repCode: null,
        });

        const before = yield* client.listStaffDirectory().pipe(as(floor));
        expect(before.map((m) => ({ ...m }))).toEqual(
          expect.arrayContaining([entry(admin), entry(floor), entry(leaver)]),
        );

        yield* client.setStaffDisabled({ userId: leaver.id, disabled: true }).pipe(as(admin));
        const after = yield* client.listStaffDirectory().pipe(as(floor));
        expect(after.some((m) => m.email === leaver.email)).toBe(false);
        expect(after.some((m) => m.email === floor.email)).toBe(true);

        const pending = yield* makeUser([]);
        const refused = yield* client.listStaffDirectory().pipe(as(pending), Effect.flip);
        expect(refused._tag).toBe("Forbidden");
      }),
    );

    it.effect("grants and revokes roles, logging each change", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const admin = yield* makeUser(["admin"]);
        const user = yield* makeUser([]);

        const listed = yield* client.listStaffMembers().pipe(as(admin));
        expect(listed.find((m) => m.id === user.id)?.status).toBe("pending");

        const granted = yield* client
          .setStaffRoles({ userId: user.id, roles: ["sales", "accounts"] })
          .pipe(as(admin));
        expect(granted.roles).toEqual(["sales", "accounts"]);
        expect(granted.status).toBe("active");

        const changed = yield* client
          .setStaffRoles({ userId: user.id, roles: ["accounts", "readonly"] })
          .pipe(as(admin));
        expect(changed.roles).toEqual(["accounts", "readonly"]);

        const audit = yield* client.listAccessAudit({ userId: user.id }).pipe(as(admin));
        expect(audit.map((a) => [a.action, a.role]).sort()).toEqual(
          [
            ["grant", "accounts"],
            ["grant", "readonly"],
            ["grant", "sales"],
            ["revoke", "sales"],
          ].sort(),
        );
        expect(audit.every((a) => a.actorName === admin.name)).toBe(true);
      }),
    );

    it.effect("keeps roles for people who haven't signed in yet", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const admin = yield* makeUser(["admin"]);
        const email = `zz-${zz("E").toLowerCase()}@rlpackaging.ca`;
        const rolesOf = client.listExpectedStaff().pipe(
          as(admin),
          Effect.map((people) => people.find((p) => p.email === email)?.roles),
        );

        yield* client
          .setExpectedStaffRoles({ email, roles: ["shopfloor", "sales"] })
          .pipe(as(admin));
        expect(yield* rolesOf).toEqual(["sales", "shopfloor"]);
        yield* client.setExpectedStaffRoles({ email, roles: ["driver"] }).pipe(as(admin));
        expect(yield* rolesOf).toEqual(["driver"]);
        yield* client.setExpectedStaffRoles({ email, roles: [] }).pipe(as(admin));
        expect(yield* rolesOf).toBeUndefined();

        // Two people adding the same address: the second is told, and changes nothing.
        yield* client.setExpectedStaffRoles({ email, roles: ["sales"], seen: [] }).pipe(as(admin));
        const second = yield* client
          .setExpectedStaffRoles({ email, roles: ["driver"], seen: [] })
          .pipe(as(admin), Effect.flip);
        expect(second._tag).toBe("ValidationFailed");
        expect(yield* rolesOf).toEqual(["sales"]);

        // Someone who has signed in has roles of their own to edit.
        const known = yield* makeUser([]);
        const refused = yield* client
          .setExpectedStaffRoles({ email: known.email, roles: ["sales"] })
          .pipe(as(admin), Effect.flip);
        expect(refused._tag).toBe("ValidationFailed");

        const manager = yield* makeUser(["manager"]);
        const forbidden = yield* client
          .setExpectedStaffRoles({ email, roles: ["admin"] })
          .pipe(as(manager), Effect.flip);
        expect(forbidden).toMatchObject({ _tag: "Forbidden", permission: "users.manage" });
      }),
    );

    it.effect("gives an address outside the company an outside role and no other", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const sql = yield* SqlClient.SqlClient;
        const admin = yield* makeUser(["admin"]);
        const tag = zz("O").toLowerCase();
        const email = `zz-${tag}@zz-outside.example`;

        const staffRole = yield* client
          .setExpectedStaffRoles({ email, roles: ["designer", "readonly"] })
          .pipe(as(admin), Effect.flip);
        expect(staffRole._tag).toBe("ValidationFailed");
        yield* client.setExpectedStaffRoles({ email, roles: ["designer"] }).pipe(as(admin));
        // The database draws the same line, whatever writes to it.
        yield* sql
          .withTransaction(
            sql`INSERT INTO expected_staff_roles (email, role) VALUES (${email}, 'sales')`,
          )
          .pipe(Effect.flip);
        expect(
          (yield* client.listExpectedStaff().pipe(as(admin))).find((p) => p.email === email)?.roles,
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
        const refused = yield* client
          .setStaffRoles({ userId: id, roles: ["designer", "readonly"] })
          .pipe(as(admin), Effect.flip);
        expect(refused._tag).toBe("ValidationFailed");
        const granted = yield* client
          .setStaffRoles({ userId: id, roles: ["designer"] })
          .pipe(as(admin));
        expect(granted.roles).toEqual(["designer"]);
        // A company address may hold it too, beside its own roles.
        const staff = yield* makeUser(["sales"]);
        const both = yield* client
          .setStaffRoles({ userId: staff.id, roles: ["sales", "designer"] })
          .pipe(as(admin));
        expect(both.roles).toEqual(["sales", "designer"]);
      }),
    );

    it.effect("disables a user, ending their sessions and Claude, then enables them", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(RlOneRpcs);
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
        const before = yield* client.listStaffMembers().pipe(as(admin));
        expect(before.find((m) => m.id === user.id)?.activeSessions).toBe(1);

        const disabled = yield* client
          .setStaffDisabled({ userId: user.id, disabled: true })
          .pipe(as(admin));
        expect(disabled.status).toBe("disabled");
        expect(disabled.activeSessions).toBe(0);
        expect(disabled.roles).toEqual(["sales"]);
        expect(yield* connections).toEqual([other.id]);

        const enabled = yield* client
          .setStaffDisabled({ userId: user.id, disabled: false })
          .pipe(as(admin));
        expect(enabled.status).toBe("active");

        const audit = yield* client.listAccessAudit({ userId: user.id }).pipe(as(admin));
        expect(audit.map((a) => a.action)).toEqual(["enable", "disable"]);
      }),
    );

    it.effect("won't let an admin lock themselves out", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const admin = yield* makeUser(["admin"]);

        const demote = yield* client
          .setStaffRoles({ userId: admin.id, roles: ["manager"] })
          .pipe(as(admin), Effect.flip);
        expect(demote._tag).toBe("ValidationFailed");

        const disable = yield* client
          .setStaffDisabled({ userId: admin.id, disabled: true })
          .pipe(as(admin), Effect.flip);
        expect(disable._tag).toBe("ValidationFailed");
      }),
    );

    it.effect("keeps each user's preferences and access hours", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const admin = yield* makeUser(["admin"]);
        const user = yield* makeUser(["sales"]);
        const location = yield* fixtures.referenceCode("location", zz("L"));

        const defaults = yield* client.getStaffPreferences({ userId: user.id }).pipe(as(admin));
        expect(defaults).toMatchObject({
          defaultLocationCode: null,
          printImmediately: false,
          listPageSize: null,
          accessHours: null,
        });

        const saved = yield* client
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
        const mine = yield* client.getMyPreferences().pipe(as(user));
        expect(mine).toMatchObject({ printImmediately: true, listPageSize: 50 });
        // Saving without a page size keeps it.
        const kept = yield* client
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
        const asRep = yield* client.setStaffPreferences({ ...base, repCode: rep }).pipe(as(admin));
        expect(asRep.repCode).toBe(rep);
        expect((yield* client.getMyPreferences().pipe(as(user))).repCode).toBe(rep);
        expect((yield* client.setStaffPreferences(base).pipe(as(admin))).repCode).toBe(rep);
        const noRep = yield* client
          .setStaffPreferences({ ...base, repCode: "ZZNOREP" })
          .pipe(as(admin), Effect.flip);
        expect(noRep).toMatchObject({ _tag: "UnknownReference", field: "repCode" });
        expect(
          (yield* client.setStaffPreferences({ ...base, repCode: null }).pipe(as(admin))).repCode,
        ).toBeNull();
        const refused = yield* client
          .getStaffPreferences({ userId: admin.id })
          .pipe(as(user), Effect.flip);
        expect(refused).toMatchObject({ _tag: "Forbidden", permission: "users.manage" });

        const failures = yield* Effect.all(
          [
            client.setStaffPreferences({
              userId: user.id,
              defaultLocationCode: "ZZNOWHERE",
              printImmediately: false,
              accessHours: null,
            }),
            // Nobody locks themselves out.
            client.setStaffPreferences({
              userId: admin.id,
              defaultLocationCode: null,
              printImmediately: false,
              accessHours: { from: "08:00", until: "16:00" },
            }),
            client.setStaffPreferences({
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
        const own = yield* client
          .setStaffPreferences({
            userId: admin.id,
            defaultLocationCode: null,
            printImmediately: true,
            accessHours: null,
          })
          .pipe(as(admin));
        expect(own.printImmediately).toBe(true);
      }),
    );

    it.effect("keeps each person's own dashboard layouts, and puts the default back", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const admin = yield* makeUser(["admin"]);
        const user = yield* makeUser(["readonly"]);
        expect((yield* client.getMyPreferences().pipe(as(user))).dashboards).toEqual([]);

        // Any signed-in role arranges their own; repeats are dropped.
        yield* client
          .setMyDashboard({ dashboard: "sales", panels: ["readyToSend", "queues", "queues"] })
          .pipe(as(user));
        const both = yield* client
          .setMyDashboard({ dashboard: "overview", panels: [] })
          .pipe(as(user));
        expect(both.dashboards).toEqual([
          { dashboard: "sales", panels: ["readyToSend", "queues"] },
          { dashboard: "overview", panels: [] },
        ]);

        // An admin's later change to the rest keeps them; reset forgets one dashboard.
        yield* client
          .setStaffPreferences({
            userId: user.id,
            defaultLocationCode: null,
            printImmediately: true,
            accessHours: null,
          })
          .pipe(as(admin));
        const reset = yield* client
          .setMyDashboard({ dashboard: "sales", panels: null })
          .pipe(as(user));
        expect(reset).toMatchObject({
          printImmediately: true,
          dashboards: [{ dashboard: "overview", panels: [] }],
        });
        // Nobody else's changes.
        expect((yield* client.getMyPreferences().pipe(as(admin))).dashboards).toEqual([]);
      }),
    );

    it.effect("turns compact view off only for whoever asked", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const admin = yield* makeUser(["admin"]);
        const user = yield* makeUser(["readonly"]);
        const compact = (who: typeof user) =>
          client.getMyPreferences().pipe(
            as(who),
            Effect.map((p) => p.compactView),
          );
        // On for everyone to start with.
        expect(yield* compact(user)).toBe(true);

        // Any signed-in role sets their own. There is no way to name someone else: a user id
        // sent along is ignored.
        const forAdmin = { compact: false, userId: admin.id };
        expect((yield* client.setCompactView(forAdmin).pipe(as(user))).compactView).toBe(false);
        expect(yield* compact(user)).toBe(false);
        expect(yield* compact(admin)).toBe(true);

        // An admin's change to the rest of their preferences keeps it.
        const after = yield* client
          .setStaffPreferences({
            userId: user.id,
            defaultLocationCode: null,
            printImmediately: true,
            accessHours: null,
          })
          .pipe(as(admin));
        expect(after).toMatchObject({ printImmediately: true, compactView: false });

        yield* client.setCompactView({ compact: true }).pipe(as(user));
        expect(yield* compact(user)).toBe(true);
      }),
    );

    it.effect("adds and removes only the roles ticked or unticked since the form opened", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const admin = yield* makeUser(["admin"]);
        const user = yield* makeUser(["sales"]);
        const seen = ["sales"] as const;
        yield* client
          .setStaffRoles({ userId: user.id, roles: ["sales", "estimating"], seen })
          .pipe(as(admin));
        const both = yield* client
          .setStaffRoles({ userId: user.id, roles: ["sales", "purchasing"], seen })
          .pipe(as(admin));
        expect(both.roles.toSorted()).toEqual(["estimating", "purchasing", "sales"]);
      }),
    );

    it.effect("lists a user outside their access hours as restricted", () =>
      Effect.gen(function* () {
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const admin = yield* makeUser(["admin"]);
        const user = yield* makeUser(["sales"]);
        // An hour that starts six hours from now, in Vancouver, whenever this runs.
        const hour = (add: number) => plantTimeOfDay(new Date(Date.now() + add * 3_600_000));
        yield* client
          .setStaffPreferences({
            userId: user.id,
            defaultLocationCode: null,
            printImmediately: false,
            listPageSize: null,
            accessHours: { from: hour(6), until: hour(7) },
          })
          .pipe(as(admin));
        const members = yield* client.listStaffMembers().pipe(as(admin));
        expect(members.find((m) => m.id === user.id)?.status).toBe("restricted");
      }),
    );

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

    it.effect("keeps at least one active admin", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const client = yield* RpcTest.makeClient(RlOneRpcs);
        const actor = yield* makeUser(["admin"]);
        const other = yield* makeUser(["admin"]);

        // Inside a transaction that is rolled back: leave `other` the only admin, then
        // have `actor` (now an admin by header only) try to demote them.
        const error = yield* Effect.gen(function* () {
          yield* sql`DELETE FROM staff_roles WHERE role = 'admin' AND user_id <> ${other.id}`;
          const failed = yield* client
            .setStaffRoles({ userId: other.id, roles: [] })
            .pipe(as(actor), Effect.flip);
          return yield* Effect.fail(failed);
        }).pipe(sql.withTransaction, Effect.flip);
        expect(error).toMatchObject({ _tag: "ValidationFailed" });

        const after = yield* client.listStaffMembers().pipe(as(actor));
        expect(after.find((m) => m.id === other.id)?.roles).toEqual(["admin"]);
      }),
    );
  });
});
