import * as NodePath from "node:path";
import { PgClient } from "@effect/sql-pg";
import {
  isWrite,
  RlOneRpcs,
  type Role,
  RPC_PERMISSIONS,
  type RpcName,
  staffUserWithRoles,
} from "@rl-one/domain";
import { RpcHandlers } from "@rl-one/server";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpEffect from "effect/http/HttpEffect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { RpcSerialization, RpcServer } from "effect/rpc";
import * as Scope from "effect/Scope";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { devDatabaseUrl } from "../../../infra/dev-database.ts";
import { staffUserFromAccessToken } from "../src/server/bearer.ts";
import { type BackendFetch, callBackend } from "../src/server/mcp/backend.ts";
import {
  type McpAuthentication,
  makeMcpHandler,
  READ_ONLY_CONNECTION,
} from "../src/server/mcp/server.ts";
import { MCP_TOOLS, readTool, WRITE_SCOPE, writeTool } from "../src/server/mcp/tools.ts";
import { issueMcpAccessToken, makeTestAuth, TEST_RESOURCE } from "./support/oauth.ts";

// Runs against DATABASE_URL (CI), or locally this checkout's migrated database, like the
// server tests. The backend is the real one, in process: every handler and the real
// `Authentication` middleware, so permissions are enforced as on the deployed worker.
const connectionString =
  process.env.DATABASE_URL ?? devDatabaseUrl(NodePath.resolve(import.meta.dirname, "../../.."));
const pool = new pg.Pool({ connectionString });

const scope = Effect.runSync(Scope.make());
let backend: BackendFetch;

beforeAll(async () => {
  // The made-up member of staff `staff()` gives, as a user, since changes record who made them.
  await pool.query(
    `INSERT INTO auth_user (id, name, email, email_verified)
     VALUES ('zz-mcp-user', 'ZZ MCP', 'zz-mcp@rlpackaging.ca', true) ON CONFLICT DO NOTHING`,
  );
  backend = await Effect.runPromise(
    Effect.gen(function* () {
      const services = yield* Layer.buildWithScope(
        Layer.mergeAll(RpcHandlers, RpcSerialization.layerJson).pipe(
          Layer.provide(
            PgClient.layerConfig({ url: Config.succeed(Redacted.make(connectionString)) }),
          ),
        ),
        scope,
      );
      const http = yield* RpcServer.toHttpEffect(RlOneRpcs).pipe(
        Effect.provideContext(services),
        Scope.provide(scope),
      );
      return HttpEffect.toWebHandler(http);
    }),
  );
});

afterAll(async () => {
  await Effect.runPromise(Scope.close(scope, Exit.void));
  await pool.end();
});

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const zz = () => {
  let code = "ZZM";
  while (code.length < 10) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code;
};

/**
 * A made-up member of staff holding `roles`, as the bearer-token check would give them, on a
 * connection granted `scopes` (by default, allowed to make changes).
 */
const staff = (
  roles: ReadonlyArray<Role>,
  scopes: ReadonlyArray<string> = ["offline_access", WRITE_SCOPE],
): McpAuthentication => {
  const user = staffUserWithRoles(
    { id: "zz-mcp-user", email: "zz-mcp@rlpackaging.ca", name: "ZZ MCP" },
    roles,
  );
  return {
    ok: true,
    user: { ...user, roles: [...user.roles], permissions: [...user.permissions] },
    scopes,
  };
};

const refused = (): McpAuthentication => ({
  ok: false,
  response: new Response(null, {
    status: 401,
    headers: {
      "www-authenticate":
        'Bearer resource_metadata="http://localhost/.well-known/oauth-protected-resource"',
    },
  }),
});

const handlerAs = (auth: () => McpAuthentication) =>
  makeMcpHandler({ authenticate: async () => auth(), backend: (r) => backend(r), version: "test" });

let nextId = 1;
const post = (handler: (r: Request) => Promise<Response>, body: unknown, headers = {}) =>
  handler(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

const rpc = async (
  handler: (r: Request) => Promise<Response>,
  method: string,
  params: object = {},
) => {
  const response = await post(handler, { jsonrpc: "2.0", id: nextId++, method, params });
  expect(response.status).toBe(200);
  return (await response.json()) as {
    result?: Record<string, unknown>;
    error?: { code: number; message: string };
  };
};

const callTool = async (handler: (r: Request) => Promise<Response>, name: string, args: object) => {
  const { result } = await rpc(handler, "tools/call", { name, arguments: args });
  const content = result?.content as Array<{ type: string; text: string }>;
  return { isError: result?.isError === true, text: content[0]!.text };
};

describe("the MCP endpoint", () => {
  it("refuses a request without a valid token with the OAuth challenge", async () => {
    const response = await post(handlerAs(refused), {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain("resource_metadata=");
  });

  it("initializes without a session, answering the client's protocol version", async () => {
    const handler = handlerAs(() => staff(["sales"]));
    const response = await post(handler, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "zz" } },
    });
    expect(response.headers.get("mcp-session-id")).toBeNull();
    const { result } = (await response.json()) as { result: Record<string, unknown> };
    expect(result.protocolVersion).toBe("2025-06-18");
    expect(result.capabilities).toEqual({ tools: { listChanged: false } });
    expect(result.instructions).toContain("sixteenths");

    const unknown = await rpc(handler, "initialize", { protocolVersion: "1999-01-01" });
    expect(unknown.result?.protocolVersion).toBe("2025-11-25");

    const notification = await post(handler, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(notification.status).toBe(202);
  });

  it("lists every tool with its annotations, and its RPC's payload as the input schema", async () => {
    const { result } = await rpc(
      handlerAs(() => staff(["sales"])),
      "tools/list",
    );
    const tools = result?.tools as Array<{
      name: string;
      inputSchema: { type: string; properties: Record<string, unknown>; required?: string[] };
      annotations: Record<string, unknown>;
    }>;
    expect(tools.map((t) => t.name)).toEqual(MCP_TOOLS.map((t) => t.name));
    for (const tool of tools) {
      const writes = MCP_TOOLS.find((t) => t.name === tool.name)!.writes;
      expect(tool.annotations.readOnlyHint, tool.name).toBe(!writes);
      if (!writes) expect(tool.annotations.destructiveHint, tool.name).toBe(false);
      expect(tool.inputSchema.type).toBe("object");
    }
    const getSpec = tools.find((t) => t.name === "getSpec")!;
    expect(getSpec.inputSchema.required).toEqual(["specNo"]);
    expect(Object.keys(getSpec.inputSchema.properties)).toEqual(["specNo", "versionNo"]);

    // A tool on a general RPC: its fixed argument is hidden, its loose field typed.
    const saveTaxCode = tools.find((t) => t.name === "saveTaxCode")!;
    expect(Object.keys(saveTaxCode.inputSchema.properties)).not.toContain("kind");
    expect(saveTaxCode.inputSchema.required).toEqual(["code"]);
    expect(saveTaxCode.inputSchema.properties.attributes).toMatchObject({
      type: "object",
      required: ["ratePct"],
    });
    // Applying a price change twice changes prices twice.
    const apply = tools.find((t) => t.name === "applySupplierPriceChange")!;
    expect(apply.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
    });
  });

  it("calls the backend as the signed-in member of staff", async () => {
    const code = zz();
    await pool.query("INSERT INTO customers (code, name) VALUES ($1, 'ZZ MCP Customer')", [code]);
    const handler = handlerAs(() => staff(["sales"]));

    const found = await callTool(handler, "getCustomer", { code });
    expect(found.isError).toBe(false);
    expect(JSON.parse(found.text)).toMatchObject({ code, name: "ZZ MCP Customer" });

    const listed = await callTool(handler, "listCustomers", { search: code });
    expect(JSON.parse(listed.text)).toEqual([expect.objectContaining({ code })]);
  });

  it("surfaces the backend's Forbidden as a tool error when the user lacks the view permission", async () => {
    const code = zz();
    await pool.query("INSERT INTO customers (code, name) VALUES ($1, 'ZZ MCP Customer')", [code]);
    // Shop floor staff don't hold sales.view.
    const forbidden = await callTool(
      handlerAs(() => staff(["shopfloor"])),
      "getCustomer",
      {
        code,
      },
    );
    expect(forbidden).toEqual({
      isError: true,
      text: expect.stringContaining(
        "Forbidden: the signed-in person's RL One roles don't allow this (it needs the \"sales.view\" permission)",
      ),
    });
    // A member of staff waiting for access (no roles) may do nothing.
    const pending = await callTool(
      handlerAs(() => staff([])),
      "listFlutes",
      {},
    );
    expect(pending.isError).toBe(true);
    expect(pending.text).toContain("Forbidden");
  });

  it("reports bad arguments and the contract's own errors as tool errors", async () => {
    const handler = handlerAs(() => staff(["admin"]));
    const invalid = await callTool(handler, "getCustomer", { code: 42 });
    expect(invalid.isError).toBe(true);
    expect(invalid.text).toContain("Invalid arguments for getCustomer");

    const missing = await callTool(handler, "getCustomer", { code: zz() });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("CustomerNotFound");

    const unknown = await rpc(handler, "tools/call", { name: "createSpec", arguments: {} });
    expect(unknown.error?.code).toBe(-32602);
  });

  it("answers JSON-RPC errors for what it doesn't serve", async () => {
    const handler = handlerAs(() => staff(["sales"]));
    expect((await rpc(handler, "resources/list")).error?.code).toBe(-32601);
    const get = await handler(new Request("http://localhost/mcp"));
    expect(get.status).toBe(405);
    const otherSite = await post(
      handler,
      { jsonrpc: "2.0", id: 1, method: "ping" },
      {
        origin: "https://zz-elsewhere.example",
      },
    );
    expect(otherSite.status).toBe(403);
    const badVersion = await post(
      handler,
      { jsonrpc: "2.0", id: 1, method: "ping" },
      {
        "mcp-protocol-version": "1999-01-01",
      },
    );
    expect(badVersion.status).toBe(400);
  });
});

describe("the MCP write tools", () => {
  const number = () => `ZZ-${zz().slice(3)}`;
  const json = (text: string) => JSON.parse(text) as Record<string, unknown>;

  it("add, change and retire a die as the signed-in member of staff", async () => {
    const handler = handlerAs(() => staff(["production"]));
    const created = await callTool(handler, "createTooling", {
      kind: "die",
      number: number(),
      description: "ZZ test die",
      dieType: "flatbed",
      numberUp: 4,
      location: "ZZ shelf",
    });
    expect(created.isError, created.text).toBe(false);
    const die = json(created.text);
    expect(die).toMatchObject({ kind: "die", condition: "good", numberUp: 4 });

    const moved = await callTool(handler, "updateTooling", { id: die.id, location: "ZZ rack 2" });
    expect(json(moved.text)).toMatchObject({ location: "ZZ rack 2", description: "ZZ test die" });

    const retired = await callTool(handler, "retireTooling", { id: die.id, note: "ZZ worn out" });
    expect(json(retired.text)).toMatchObject({
      condition: "retired",
      conditionNote: "ZZ worn out",
    });
  });

  it("save a tax code through the code table, checking its attributes", async () => {
    const handler = handlerAs(() => staff(["admin"]));
    const code = `ZZT${zz().slice(3, 9)}`;
    const saved = await callTool(handler, "saveTaxCode", {
      code,
      description: "ZZ GST and PST",
      attributes: {
        ratePct: 12,
        components: [
          { name: "GST", ratePct: 5 },
          { name: "PST", ratePct: 7 },
        ],
      },
    });
    expect(saved.isError, saved.text).toBe(false);
    expect(json(saved.text)).toMatchObject({ kind: "tax_code", code, active: true });

    const listed = await callTool(handler, "listReferenceCodes", { kind: "tax_code", limit: 1000 });
    expect(JSON.parse(listed.text)).toContainEqual(
      expect.objectContaining({ code, attributes: expect.objectContaining({ ratePct: 12 }) }),
    );

    // Components that don't add up to the rate are refused before the backend is called.
    const wrong = await callTool(handler, "saveTaxCode", {
      code,
      attributes: { ratePct: 12, components: [{ name: "GST", ratePct: 5 }] },
    });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain("Invalid arguments for saveTaxCode");

    const retired = await callTool(handler, "setReferenceCodeActive", {
      kind: "tax_code",
      code,
      active: false,
    });
    expect(json(retired.text)).toMatchObject({ code, active: false });
  });

  it("preview, then apply, a supplier price change", async () => {
    const supplierCode = zz();
    await pool.query("INSERT INTO suppliers (code, name) VALUES ($1, 'ZZ MCP Supplier')", [
      supplierCode,
    ]);
    const { rows } = await pool.query<{ id: number }>(
      "INSERT INTO materials (grade, description) VALUES ($1, 'ZZ MCP board') RETURNING id",
      [`ZZG${zz().slice(3, 9)}`],
    );
    const admin = staff(["admin"]);
    if (!admin.ok) throw new Error("unreachable");
    const { id, email, name, roles, permissions } = admin.user;
    const set = await Effect.runPromise(
      callBackend(
        backend,
        JSON.stringify({ id, email, name, roles, permissions }),
        "upsertSupplierMaterial",
        {
          materialId: rows[0]!.id,
          supplierCode,
          bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
        },
      ),
    );
    expect(Exit.isSuccess(set), String(Exit.isFailure(set) && JSON.stringify(set.cause))).toBe(
      true,
    );

    const handler = handlerAs(() => admin);
    const change = { supplierCode, method: "pct", value: 10, rounding: "nearest" };
    const preview = await callTool(handler, "previewSupplierPriceChange", change);
    expect(json(preview.text)).toMatchObject({
      lines: [
        expect.objectContaining({ newBands: [expect.objectContaining({ pricePerMsf: 110 })] }),
      ],
    });
    const applied = await callTool(handler, "applySupplierPriceChange", {
      ...change,
      reason: "ZZ supplier letter",
    });
    expect(applied.isError, applied.text).toBe(false);
    expect(json(applied.text)).toMatchObject({ supplierCode, materials: 1 });
    const prices = await callTool(handler, "listSupplierMaterials", { supplierCode });
    expect(JSON.parse(prices.text)[0].bands[0].pricePerMsf).toBe(110);
  });

  it("refuse on a connection that may only read, without calling the backend", async () => {
    const number_ = number();
    const readOnly = handlerAs(() => staff(["admin"], ["offline_access"]));
    const refused = await callTool(readOnly, "createTooling", { kind: "plate", number: number_ });
    expect(refused).toEqual({ isError: true, text: READ_ONLY_CONNECTION });
    const { rows } = await pool.query("SELECT 1 FROM tooling WHERE number = $1", [number_]);
    expect(rows).toEqual([]);
    // Reading still works on it.
    expect((await callTool(readOnly, "listFlutes", {})).isError).toBe(false);
  });

  it("are refused by the backend when the person's roles don't allow the change", async () => {
    const forbidden = await callTool(
      handlerAs(() => staff(["shopfloor"])),
      "createTooling",
      { kind: "die", number: number() },
    );
    expect(forbidden.isError).toBe(true);
    expect(forbidden.text).toContain('"production.edit"');
  });
});

describe("the MCP endpoint with a real access token", () => {
  // The whole path as on the Worker: a token from RL One's OAuth server, resolved to the
  // member of staff and their roles, then a tool call on the backend as them.
  const handlerWithTokens = () => {
    const auth = makeTestAuth(pool);
    return makeMcpHandler({
      authenticate: (request) =>
        staffUserFromAccessToken(auth, pool, request, {
          resource: TEST_RESOURCE,
          admins: [],
          production: false,
        }),
      backend: (r) => backend(r),
      version: "test",
    });
  };

  it("round-trips a tool call as the token's user", async () => {
    const code = zz();
    await pool.query("INSERT INTO customers (code, name) VALUES ($1, 'ZZ MCP Customer')", [code]);
    const handler = handlerWithTokens();
    const call = async (email: string, roles: ReadonlyArray<Role>, name: string, args: object) => {
      const { accessToken } = await issueMcpAccessToken({ pool, email, roles });
      const response = await post(
        handler,
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
        { authorization: `Bearer ${accessToken}` },
      );
      return (
        (await response.json()) as { result: { isError?: boolean; content: [{ text: string }] } }
      ).result;
    };

    const found = await call("zz-mcp-sales@rlpackaging.ca", ["sales"], "getCustomer", { code });
    // Claude asked for both scopes and the test allowed both.
    expect(found.isError).toBeUndefined();
    expect(found.isError).toBeUndefined();
    expect(JSON.parse(found.content[0].text)).toMatchObject({ code });

    // Shop floor staff don't hold sales.view: the backend refuses the same call for them.
    const refused = await call("zz-mcp-floor@rlpackaging.ca", ["shopfloor"], "getCustomer", {
      code,
    });
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain('"sales.view"');
  });

  it("lets a write tool run only if the person allowed changes when connecting", async () => {
    const handler = handlerWithTokens();
    const scope = `offline_access ${WRITE_SCOPE}`;
    const createPlate = async (accessToken: string) => {
      const response = await post(
        handler,
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "createTooling", arguments: { kind: "plate", number: `ZZ-${zz()}` } },
        },
        { authorization: `Bearer ${accessToken}` },
      );
      return (
        (await response.json()) as { result: { isError?: boolean; content: [{ text: string }] } }
      ).result;
    };

    const allowed = await issueMcpAccessToken({
      pool,
      email: "zz-mcp-planner@rlpackaging.ca",
      roles: ["production"],
      scope,
    });
    expect(allowed.scope?.split(" ")).toContain(WRITE_SCOPE);
    const made = await createPlate(allowed.accessToken);
    expect(made.isError, made.content[0].text).toBeUndefined();

    // The consent page's box unticked: the same request, granted without the write scope.
    const declined = await issueMcpAccessToken({
      pool,
      email: "zz-mcp-planner2@rlpackaging.ca",
      roles: ["production"],
      scope,
      grant: "offline_access",
    });
    expect(declined.scope).toBe("offline_access");
    const refused = await createPlate(declined.accessToken);
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toBe(READ_ONLY_CONNECTION);
  });

  it("refuses a request with no token or a bad one", async () => {
    const handler = handlerWithTokens();
    const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
    const none = await post(handler, ping);
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toContain("resource_metadata=");
    const bad = await post(handler, ping, { authorization: "Bearer zz-not-a-token" });
    expect(bad.status).toBe(401);
    expect(bad.headers.get("www-authenticate")).toContain('error="invalid_token"');
  });
});

describe("the MCP tools", () => {
  it("are marked as writes exactly when their RPC writes", () => {
    for (const tool of MCP_TOOLS) expect(isWrite(tool.rpc), tool.name).toBe(tool.writes);
    expect(new Set(MCP_TOOLS.map((t) => t.name)).size).toBe(MCP_TOOLS.length);
  });

  it("can't make a read-only tool from an RPC that writes, or a write tool from a read", () => {
    // @ts-expect-error createSpec writes, so it isn't a ReadRpcName.
    expect(() => readTool("createSpec", { title: "", description: "" })).toThrow(/read-only/);
    const spec = { title: "", description: "", destructive: false, idempotent: true };
    // @ts-expect-error getSpec only reads, so it isn't a WriteRpcName.
    expect(() => writeTool("getSpec", spec)).toThrow(/readTool/);
    // The types and isWrite agree for every RPC: each is refused even through a cast.
    for (const name of Object.keys(RPC_PERMISSIONS) as Array<RpcName>) {
      if (isWrite(name)) {
        expect(() => readTool(name as never, spec), name).toThrow();
      } else {
        expect(() => writeTool(name as never, spec), name).toThrow();
      }
    }
  });
});
