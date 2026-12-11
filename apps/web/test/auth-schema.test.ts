import { getMigrations } from "better-auth/db/migration";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { authOptions } from "../src/server/auth-options.ts";

// Runs against DATABASE_URL (the local docker Postgres, migrated), like the server tests.
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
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
