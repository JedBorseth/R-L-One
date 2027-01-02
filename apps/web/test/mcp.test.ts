import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isSave, isWrite, type Role } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { WRITE_SCOPE } from "../src/server/auth-options.ts";
import { staffUserFromAccessToken } from "../src/server/bearer.ts";
import { INSTRUCTIONS_MAX, MCP_INSTRUCTIONS } from "../src/server/mcp/instructions.ts";
import { makeMcpHandler, READ_ONLY_CONNECTION } from "../src/server/mcp/server.ts";
import {
  CONFIRM,
  inputSchema,
  isRpcTool,
  readTool,
  rpcFor,
  toolPayload,
  writeTool,
} from "../src/server/mcp/tool.ts";
import { MCP_TOOLS } from "../src/server/mcp/tools.ts";
import {
  as,
  backend,
  callTool,
  handlerAs,
  newCustomer,
  pool,
  post,
  refused,
  rpc,
  staff,
  TEST_SECRET,
  toolJson,
  zz,
} from "./support/mcp.ts";
import { issueMcpAccessToken, makeTestAuth, TEST_RESOURCE } from "./support/oauth.ts";

const RPC_TOOLS = MCP_TOOLS.filter(isRpcTool);

describe("the MCP endpoint", () => {
  it("initializes without a session, answering the client's protocol version", async () => {
    const handler = as("sales");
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
    const { result } = await rpc(as("admin"), "tools/list");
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

  it("lists only the tools the person's roles allow", async () => {
    const namesFor = async (role: Role) => {
      const { result } = await rpc(as(role), "tools/list");
      return (result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    };
    const floor = await namesFor("shopfloor");
    // The shop floor sees jobs and adds a photo to one, but not customers or their complaints.
    expect(floor).toEqual(expect.arrayContaining(["getWorksOrder", "addFile", "findActions"]));
    for (const name of ["getCustomer", "createComplaint", "enterSalesOrder", "listInvoices"]) {
      expect(floor).not.toContain(name);
    }
    expect(await namesFor("sales")).toEqual(
      expect.arrayContaining(["getCustomer", "createComplaint", "enterSalesOrder"]),
    );
  });

  it("surfaces the backend's Forbidden as a tool error when the user lacks the view permission", async () => {
    const code = await newCustomer();
    // Shop floor staff don't hold sales.view.
    const forbidden = await callTool(as("shopfloor"), "getCustomer", { code });
    expect(forbidden).toEqual({
      isError: true,
      text: expect.stringContaining(
        "Forbidden: the signed-in person's RL One roles don't allow this (it needs the \"sales.view\" permission)",
      ),
    });
  });

  it("reports bad arguments and the contract's own errors as tool errors", async () => {
    const handler = as("admin");
    await refused(handler, "getCustomer", { code: 42 }, "Invalid arguments for getCustomer");
    await refused(handler, "getCustomer", { code: zz() }, "CustomerNotFound");
    // A field it doesn't take is refused, not dropped: Claude would think it had been used.
    const extra = { code: zz(), name: "ZZ" };
    await refused(handler, "getCustomer", extra, "Invalid arguments for getCustomer");

    const unknown = await rpc(handler, "tools/call", { name: "createSpec", arguments: {} });
    expect(unknown.error?.code).toBe(-32602);
  });

  it("answers JSON-RPC errors for what it doesn't serve", async () => {
    const handler = as("sales");
    expect((await rpc(handler, "resources/list")).error?.code).toBe(-32601);
    const get = await handler(new Request("http://localhost/mcp"));
    expect(get.status).toBe(405);
    const ping = (headers: object) =>
      post(handler, { jsonrpc: "2.0", id: 1, method: "ping" }, headers);
    expect((await ping({ origin: "https://zz-elsewhere.example" })).status).toBe(403);
    expect((await ping({ "mcp-protocol-version": "1999-01-01" })).status).toBe(400);
  });
});

describe("the MCP write tools", () => {
  it("save a tax code through the code table, checking its attributes", async () => {
    const handler = as("admin");
    const code = `ZZT${zz().slice(3, 9)}`;
    const saved = await toolJson(handler, "saveTaxCode", {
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
    expect(saved).toMatchObject({ kind: "tax_code", code, active: true });

    const codes = await toolJson(handler, "listReferenceCodes", { kind: "tax_code", limit: 1000 });
    expect(codes).toContainEqual(
      expect.objectContaining({ code, attributes: expect.objectContaining({ ratePct: 12 }) }),
    );

    // Components that don't add up to the rate are refused before the backend is called.
    const wrong = { code, attributes: { ratePct: 12, components: [{ name: "GST", ratePct: 5 }] } };
    await refused(handler, "saveTaxCode", wrong, "Invalid arguments for saveTaxCode");
  });

  it("refuse on a connection that may only read, without calling the backend", async () => {
    const number = `ZZ-${zz().slice(3)}`;
    const readOnly = handlerAs(() => staff(["admin"], ["offline_access"]));
    const answer = await callTool(readOnly, "createTooling", { kind: "plate", number });
    expect(answer).toEqual({ isError: true, text: READ_ONLY_CONNECTION });
    const { rows } = await pool.query("SELECT 1 FROM tooling WHERE number = $1", [number]);
    expect(rows).toEqual([]);
    // Reading still works on it.
    expect((await callTool(readOnly, "listFlutes", {})).isError).toBe(false);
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
        }),
      backend,
      version: "test",
      secret: TEST_SECRET,
    });
  };

  /** Calls a tool the way Claude does, with the token it was given. */
  const callWith = async (accessToken: string, name: string, args: object) => {
    const response = await post(
      handlerWithTokens(),
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
      { authorization: `Bearer ${accessToken}` },
    );
    return (
      (await response.json()) as { result: { isError?: boolean; content: [{ text: string }] } }
    ).result;
  };

  it("round-trips a tool call as the token's user", async () => {
    const code = await newCustomer();
    const { accessToken } = await issueMcpAccessToken({
      pool,
      email: "zz-mcp-sales@rlpackaging.ca",
      roles: ["sales"],
    });
    const found = await callWith(accessToken, "getCustomer", { code });
    // Claude asked for both scopes and the test allowed both.
    expect(found.isError).toBeUndefined();
    expect(JSON.parse(found.content[0].text)).toMatchObject({ code });
  });

  it("lets a write tool run only if the person allowed changes when connecting", async () => {
    // One who asks for both scopes, and is granted what the consent page says.
    const planner = (email: string, grant?: string) =>
      issueMcpAccessToken({
        pool,
        email,
        roles: ["production"],
        scope: `offline_access ${WRITE_SCOPE}`,
        ...(grant === undefined ? {} : { grant }),
      });
    const createPlate = (accessToken: string) =>
      callWith(accessToken, "createTooling", { kind: "plate", number: `ZZ-${zz()}` });

    const allowed = await planner("zz-mcp-planner@rlpackaging.ca");
    expect(allowed.scope?.split(" ")).toContain(WRITE_SCOPE);
    const made = await createPlate(allowed.accessToken);
    expect(made.isError, made.content[0].text).toBeUndefined();

    // The consent page's box unticked: the same request, granted without the write scope.
    const declined = await planner("zz-mcp-planner2@rlpackaging.ca", "offline_access");
    expect(declined.scope).toBe("offline_access");
    const answer = await createPlate(declined.accessToken);
    expect(answer.isError).toBe(true);
    expect(answer.content[0].text).toBe(READ_ONLY_CONNECTION);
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
    for (const tool of RPC_TOOLS) expect(isWrite(tool.rpc), tool.name).toBe(tool.writes);
    expect(new Set(MCP_TOOLS.map((t) => t.name)).size).toBe(MCP_TOOLS.length);
  });

  const caller = { email: "zz@rlpackaging.ca", today: "2026-12-17" };

  it("fill in today and the caller, and need no argument they fill in", () => {
    const brief = RPC_TOOLS.find((t) => t.name === "operationsBrief")!;
    expect(toolPayload(brief, {}, caller)).toMatchObject({ asOf: "2026-12-17" });
    expect(toolPayload(brief, { asOf: "2026-12-01" }, caller)).toMatchObject({
      asOf: "2026-12-01",
    });
    expect(inputSchema(brief)).not.toHaveProperty("required");
    expect(inputSchema(brief).properties).toHaveProperty("asOf");

    // A fixed argument wins over whatever is sent, and isn't in the schema.
    const mine = RPC_TOOLS.find((t) => t.name === "listMyCrmTasks")!;
    expect(toolPayload(mine, { assignedTo: "zz-other@rlpackaging.ca" }, caller)).toMatchObject({
      assignedTo: "zz@rlpackaging.ca",
    });
    expect(inputSchema(mine).properties).not.toHaveProperty("assignedTo");
  });

  it("name only fields their RPC takes, and say so when they change something", () => {
    for (const tool of RPC_TOOLS) {
      const payload = (rpcFor(tool.rpc)!.payloadSchema as { fields?: object }).fields ?? {};
      const named = [
        ...Object.keys(toolPayload(tool, {}, caller)),
        ...Object.keys(tool.fields),
        ...(tool.only ?? []),
      ];
      for (const field of named) expect(Object.keys(payload), tool.name).toContain(field);
    }
    for (const tool of MCP_TOOLS) {
      // A preview changes nothing although its RPC needs an edit permission.
      const changes = isRpcTool(tool) ? isSave(tool.rpc) : tool.writes;
      expect(tool.description.endsWith(CONFIRM), tool.name).toBe(changes);
    }
  });

  it("come with instructions short enough that no client cuts them off", () => {
    expect(MCP_INSTRUCTIONS.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX);
  });

  it("are all listed in docs/mcp.md", () => {
    const docs = readFileSync(resolve(import.meta.dirname, "../../../docs/mcp.md"), "utf8");
    const missing = MCP_TOOLS.filter((t) => !docs.includes(`\`${t.name}\``)).map((t) => t.name);
    expect(missing).toEqual([]);
  });

  it("can't make a read-only tool from an RPC that writes, or a write tool from a read", () => {
    // @ts-expect-error createSpec writes, so it isn't a ReadRpcName.
    expect(() => readTool("createSpec", { title: "", description: "" })).toThrow(/read-only/);
    const spec = { title: "", description: "", destructive: false, idempotent: true };
    // @ts-expect-error getSpec only reads, so it isn't a WriteRpcName.
    expect(() => writeTool("getSpec", spec)).toThrow(/readTool/);
  });
});
