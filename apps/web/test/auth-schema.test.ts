import * as NodePath from "node:path";
import { getMigrations } from "better-auth/db/migration";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { devDatabaseUrl } from "../../../infra/dev-database.ts";
import { authOptions } from "../src/server/auth-options.ts";

// Runs against DATABASE_URL (CI), or locally this checkout's migrated database, like the
// server tests.
const connectionString =
  process.env.DATABASE_URL ?? devDatabaseUrl(NodePath.resolve(import.meta.dirname, "../../.."));
const pool = new pg.Pool({ connectionString });
afterAll(() => pool.end());

describe("auth tables", () => {
  it("match what Better Auth expects (apps/server/migrations/*_auth.sql)", async () => {
    const options = authOptions({
      pool,
      secret: "test-secret-test-secret-test-secret",
      baseURL: "http://localhost",
      microsoft: { clientId: "zz-client", tenantId: "zz-tenant", clientSecret: "zz-secret" },
    });
    const { toBeCreated, toBeAdded } = await getMigrations(options);
    expect(toBeCreated.map((t) => t.table)).toEqual([]);
    expect(toBeAdded.map((t) => [t.table, Object.keys(t.fields)])).toEqual([]);
  });
});
