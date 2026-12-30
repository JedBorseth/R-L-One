import pg from "pg";
import { afterAll, expect, it } from "vitest";
import { maySignIn } from "../src/server/auth-options.ts";
import { lookUpStaffAccess } from "../src/server/staff-access.ts";
import { testDatabaseUrl } from "./support/oauth.ts";

const pool = new pg.Pool({ connectionString: testDatabaseUrl() });
afterAll(() => pool.end());

const makeUser = async () => {
  const id = `zz-${crypto.randomUUID()}`;
  const email = `${id}@rlpackaging.ca`;
  await pool.query(
    "INSERT INTO auth_user (id, name, email, email_verified) VALUES ($1, $1, $2, true)",
    [id, email],
  );
  return { id, email };
};

const expectRoles = (email: string, roles: ReadonlyArray<string>, grantedBy: string) =>
  pool.query(
    "INSERT INTO expected_staff_roles (email, role, granted_by) SELECT $1, unnest($2::text[]), $3",
    [email, roles, grantedBy],
  );

const lookUp = (user: { id: string; email: string }) =>
  lookUpStaffAccess(pool, user, { previewRole: undefined, admins: [] });

it("gives a newcomer the roles an admin set for their email, once", async () => {
  const admin = await makeUser();
  const user = await makeUser();
  const other = await makeUser();
  await expectRoles(user.email, ["sales", "shopfloor"], admin.id);

  expect(await lookUp(other)).toMatchObject({ status: "pending", roles: [] });
  const access = await lookUp(user);
  expect(access.status).toBe("active");
  expect([...access.roles].sort()).toEqual(["sales", "shopfloor"]);

  const audit = await pool.query(
    "SELECT actor_id, action, role FROM staff_access_audit WHERE user_id = $1 ORDER BY role",
    [user.id],
  );
  expect(audit.rows).toEqual([
    { actor_id: admin.id, action: "grant", role: "sales" },
    { actor_id: admin.id, action: "grant", role: "shopfloor" },
  ]);

  // Taking the roles away later sticks.
  await pool.query("DELETE FROM staff_roles WHERE user_id = $1", [user.id]);
  expect(await lookUp(user)).toMatchObject({ status: "pending", roles: [] });
});

it("lets an address outside the company in only while an admin has it listed", async () => {
  const admin = await makeUser();
  const email = `zz-${crypto.randomUUID()}@zz-outside.example`;
  expect(await maySignIn(pool, "zz-anyone@rlpackaging.ca")).toBe(true);
  expect(await maySignIn(pool, email)).toBe(false);

  await expectRoles(email, ["designer"], admin.id);
  expect(await maySignIn(pool, email.toUpperCase())).toBe(true);
  // The database keeps an outside address to the outside role.
  await expect(expectRoles(email, ["sales"], admin.id)).rejects.toThrow(
    /expected_staff_roles_email_check/,
  );

  // Their first sign-in gives them the role, and they stay let in as a user.
  const id = `zz-${crypto.randomUUID()}`;
  await pool.query(
    "INSERT INTO auth_user (id, name, email, email_verified) VALUES ($1, $1, $2, true)",
    [id, email],
  );
  expect(await lookUp({ id, email })).toMatchObject({ status: "active", roles: ["designer"] });
  expect(await maySignIn(pool, email)).toBe(true);

  const stranger = `zz-${crypto.randomUUID()}@zz-outside.example`;
  expect(await maySignIn(pool, stranger)).toBe(false);
});

it("gives nothing to a disabled user", async () => {
  const admin = await makeUser();
  const user = await makeUser();
  await expectRoles(user.email, ["sales"], admin.id);
  await pool.query("INSERT INTO staff_disabled (user_id) VALUES ($1)", [user.id]);
  expect((await lookUp(user)).status).toBe("disabled");
  const { rowCount } = await pool.query("SELECT 1 FROM staff_roles WHERE user_id = $1", [user.id]);
  expect(rowCount).toBe(0);
  await pool.query("DELETE FROM expected_staff_roles WHERE email = $1", [user.email]);
});
