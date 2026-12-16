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
import type { BackendFetch } from "../src/server/mcp/backend.ts";
import { type McpAuthentication, makeMcpHandler } from "../src/server/mcp/server.ts";
import { MCP_TOOLS, readTool } from "../src/server/mcp/tools.ts";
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

/** A made-up member of staff holding `roles`, as the bearer-token check would give them. */
const staff = (roles: ReadonlyArray<Role>): McpAuthentication => {
  const user = staffUserWithRoles(
    { id: "zz-mcp-user", email: "zz-mcp@rlpackaging.ca", name: "ZZ MCP" },
    roles,
  );
  return {
    ok: true,
    user: { ...user, roles: [...user.roles], permissions: [...user.permissions] },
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

  it("lists every tool as read-only, with its RPC's payload as the input schema", async () => {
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
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(tool.inputSchema.type).toBe("object");
    }
    const getSpec = tools.find((t) => t.name === "getSpec")!;
    expect(getSpec.inputSchema.required).toEqual(["specNo"]);
    expect(Object.keys(getSpec.inputSchema.properties)).toEqual(["specNo", "versionNo"]);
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
    expect(found.isError).toBeUndefined();
    expect(JSON.parse(found.content[0].text)).toMatchObject({ code });

    // Shop floor staff don't hold sales.view: the backend refuses the same call for them.
    const refused = await call("zz-mcp-floor@rlpackaging.ca", ["shopfloor"], "getCustomer", {
      code,
    });
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toContain('"sales.view"');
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
  it("are all read-only RPCs", () => {
    for (const tool of MCP_TOOLS) expect(isWrite(tool.name), tool.name).toBe(false);
  });

  it("can't be made from an RPC that writes", () => {
    // @ts-expect-error createSpec writes, so it isn't a ReadRpcName.
    expect(() => readTool("createSpec", { title: "", description: "" })).toThrow(/read-only/);
    // The type and isWrite agree for every RPC: writes are refused even through a cast.
    for (const name of Object.keys(RPC_PERMISSIONS) as Array<RpcName>) {
      if (isWrite(name)) {
        expect(() => readTool(name as never, { title: "", description: "" }), name).toThrow();
      }
    }
  });
});
