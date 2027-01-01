import { businessDate, CALLER_HEADER, STAFF_USER_HEADER, type StaffUser } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { WRITE_SCOPE } from "../auth-options.ts";
import { type BackendFetch, callBackend } from "./backend.ts";
import { FILE_LINK_PATH, signFileLink } from "./file-links.ts";
import { MCP_INSTRUCTIONS } from "./instructions.ts";
import { describeFailure, jsonResult, text } from "./result.ts";
import {
  inputSchema,
  isOfferedTo,
  isRpcTool,
  type McpTool,
  type RpcTool,
  rpcFor,
  SAID_YES_TO,
  splitSaidYes,
  type ToolContext,
  takes,
  toolPayload,
} from "./tool.ts";
import { MCP_TOOLS } from "./tools.ts";

/**
 * The MCP protocol revisions served, newest first. All are the session-era revisions:
 * this server never issues an `Mcp-Session-Id`, which they allow, so every POST stands on its
 * own and any Worker isolate can answer it.
 */
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;

/** Who a request is from: the `/rpc` proxy's user, or the response that refuses it (401). */
export type McpAuthentication =
  | {
      readonly ok: true;
      readonly user: typeof StaffUser.Encoded;
      /** The OAuth scopes the person granted: `WRITE_SCOPE` lets write tools run. */
      readonly scopes: ReadonlyArray<string>;
    }
  | { readonly ok: false; readonly response: Response };

export interface McpServerOptions {
  /** Resolves the request's bearer token to a member of staff and their permissions. */
  readonly authenticate: (request: Request) => Promise<McpAuthentication>;
  /** The private backend worker. */
  readonly backend: BackendFetch;
  readonly version: string;
  /** Signs the short-lived file links some tools give (`file-links.ts`). */
  readonly secret: string;
  /** Defaults to `MCP_TOOLS`. */
  readonly tools?: ReadonlyArray<McpTool>;
}

// ---------------------------------------------------------------------------------------
// JSON-RPC messages

const RequestId = Schema.Union([Schema.String, Schema.Number]);

const JsonRpcMessage = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: Schema.optionalKey(Schema.NullOr(RequestId)),
  method: Schema.optionalKey(Schema.String),
  params: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});
type JsonRpcMessage = typeof JsonRpcMessage.Type;

const InitializeParams = Schema.Struct({ protocolVersion: Schema.String });
const CallToolParams = Schema.Struct({
  name: Schema.String,
  arguments: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
});

const decodeBody = Schema.decodeUnknownOption(
  Schema.Union([JsonRpcMessage, Schema.Array(Schema.Unknown)]),
);
const decodeMessage = Schema.decodeUnknownOption(JsonRpcMessage);
const decodeInitialize = Schema.decodeUnknownOption(InitializeParams);
const decodeCallTool = Schema.decodeUnknownOption(CallToolParams);

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

type Reply = { readonly jsonrpc: "2.0"; readonly id: string | number | null } & (
  | { readonly result: unknown }
  | { readonly error: { readonly code: number; readonly message: string } }
);

const result = (id: string | number | null, value: unknown): Reply => ({
  jsonrpc: "2.0",
  id,
  result: value,
});
const failure = (id: string | number | null, code: number, message: string): Reply => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// ---------------------------------------------------------------------------------------
// Tool calls

/** What a write tool answers on a connection the person only let read. */
export const READ_ONLY_CONNECTION =
  "This RL One connection can only read: when it was connected, changes weren't allowed. " +
  "To let Claude make changes, disconnect RL One in Claude (Settings → Connectors), connect " +
  "it again and leave “Let it make changes as you” ticked on RL One's page.";

/** The member of staff a request is from, and what their connection may do. */
interface Caller extends ToolContext {
  readonly scopes: ReadonlyArray<string>;
}

/** Arguments a tool doesn't take are refused rather than dropped, so a slip isn't missed. */
const STRICT = { onExcessProperty: "error" } as const;

/** What is wrong with a call's arguments, for the model to put right. */
const invalid = (tool: McpTool, problem: string) =>
  text(
    `Invalid arguments for ${tool.name}. ${problem.slice(0, 1000)}\nExpected: ${JSON.stringify(inputSchema(tool))}`,
    true,
  );

/**
 * Runs an RPC tool: checks its arguments against the RPC's payload (and its typed fields), adds
 * its defaults and fixed arguments, calls the backend as the person.
 */
const runRpcTool = (
  call: ToolContext["call"],
  caller: ToolContext["caller"],
  tool: RpcTool,
  given: Readonly<Record<string, unknown>>,
) =>
  Effect.gen(function* () {
    const { args, saidYesTo } = splitSaidYes(tool, given);
    if (saidYesTo === null) return invalid(tool, `${SAID_YES_TO} is a list of questions.`);
    // The contract's schemas need no services to decode or encode.
    const rpc = rpcFor(tool.rpc)!;
    const payloadSchema = rpc.payloadSchema as Schema.Codec<unknown, unknown>;
    const successSchema = rpc.successSchema as Schema.Codec<unknown, unknown>;
    // A tool error rather than a protocol one, so the model can fix its arguments.
    const notTaken = Object.keys(args).filter((key) => !takes(tool, key));
    if (notTaken.length > 0) return invalid(tool, `It doesn't take ${notTaken.join(", ")}.`);
    for (const [key, schema] of Object.entries(tool.fields)) {
      if (args[key] === undefined) continue;
      const field = yield* Schema.decodeUnknownEffect(schema as Schema.Codec<unknown, unknown>)(
        args[key],
      ).pipe(Effect.result);
      if (field._tag === "Failure") return invalid(tool, `${key}: ${field.failure.message}`);
    }
    const payload = yield* Schema.decodeUnknownEffect(payloadSchema)(
      toolPayload(tool, args, caller),
      STRICT,
    ).pipe(Effect.result);
    if (payload._tag === "Failure") return invalid(tool, payload.failure.message);

    const exit = yield* call(
      tool.rpc,
      payload.success as Readonly<Record<string, unknown>>,
      saidYesTo,
    );
    if (Exit.isFailure(exit)) {
      const error = Cause.findErrorOption(exit.cause);
      if (Option.isNone(error)) yield* Effect.logError("MCP tool call died", exit.cause);
      return text(describeFailure(Option.getOrUndefined(error)), true);
    }
    const whole = yield* Schema.encodeUnknownEffect(successSchema)(exit.value).pipe(Effect.orDie);
    return jsonResult(tool.trim ? tool.trim(whole as never) : whole);
  });

/** Runs any tool: one that changes records only on a connection allowed to. */
const callTool = (caller: Caller, tool: McpTool, args: Readonly<Record<string, unknown>>) =>
  Effect.gen(function* () {
    if (tool.writes && !caller.scopes.includes(WRITE_SCOPE))
      return text(READ_ONLY_CONNECTION, true);
    if (isRpcTool(tool)) return yield* caller.run(tool, args);
    const decoded = yield* Schema.decodeUnknownEffect(tool.input as Schema.Codec<unknown, unknown>)(
      args,
      STRICT,
    ).pipe(Effect.result);
    if (decoded._tag === "Failure") return invalid(tool, decoded.failure.message);
    return yield* tool.run(decoded.success as never, caller);
  });

// ---------------------------------------------------------------------------------------
// Methods

const handleMessage = (
  options: McpServerOptions,
  caller: Caller,
  message: JsonRpcMessage,
): Effect.Effect<Reply | undefined> =>
  Effect.gen(function* () {
    const tools = options.tools ?? MCP_TOOLS;
    // A notification (no id) or a response to a request we never send: no reply.
    if (message.id === undefined || message.method === undefined) return undefined;
    const id = message.id;
    const params = message.params ?? {};
    switch (message.method) {
      case "initialize": {
        const requested = Option.map(decodeInitialize(params), (p) => p.protocolVersion);
        const version = Option.getOrUndefined(
          Option.filter(requested, (v) => (PROTOCOL_VERSIONS as ReadonlyArray<string>).includes(v)),
        );
        return result(id, {
          protocolVersion: version ?? PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "rl-one", title: "RL One", version: options.version },
          instructions: MCP_INSTRUCTIONS,
        });
      }
      case "ping":
        return result(id, {});
      case "tools/list":
        return result(id, {
          // Only what the person's roles allow. The backend refuses the rest anyway.
          tools: tools
            .filter((tool) => isOfferedTo(tool, caller.permissions))
            .map((tool) => ({
              name: tool.name,
              title: tool.title,
              description: tool.description,
              inputSchema: inputSchema(tool),
              annotations: tool.annotations,
            })),
        });
      case "tools/call": {
        const call = decodeCallTool(params);
        if (Option.isNone(call)) return failure(id, INVALID_PARAMS, "Expected { name, arguments }");
        const tool = tools.find((t) => t.name === call.value.name);
        if (tool === undefined) {
          return failure(id, INVALID_PARAMS, `Unknown tool: ${call.value.name}`);
        }
        return result(id, yield* callTool(caller, tool, call.value.arguments ?? {}));
      }
      default:
        return failure(id, METHOD_NOT_FOUND, `Method not found: ${message.method}`);
    }
  });

/**
 * The MCP endpoint: Streamable HTTP without sessions (docs/mcp.md). Every POST is checked
 * on its own: the bearer token gives the member of staff, and each tool call goes to the
 * backend as them, so permissions and redaction hold there; a tool that changes records also
 * needs the connection's `WRITE_SCOPE`.
 * Replies are plain JSON; there is no SSE stream (GET and DELETE answer 405).
 *
 * Hand-rolled rather than Effect's `McpServer`: its per-request transport for Workers
 * (`layerHttpRequestScoped`) serves only the sessionless 2026-07-28 revision, which Claude
 * doesn't speak yet, and its session transports keep sessions in memory, which Workers
 * isolates don't share.
 */
export const makeMcpHandler =
  (options: McpServerOptions) =>
  async (request: Request): Promise<Response> => {
    if (request.method !== "POST") {
      return new Response(null, { status: 405, headers: { allow: "POST" } });
    }
    // Browsers may not call it from other sites (DNS rebinding); Claude calls from a server.
    const origin = request.headers.get("origin");
    if (origin !== null && origin !== new URL(request.url).origin) {
      return json(failure(null, INVALID_REQUEST, "Origin not allowed"), 403);
    }
    const protocolVersion = request.headers.get("mcp-protocol-version");
    if (
      protocolVersion !== null &&
      !(PROTOCOL_VERSIONS as ReadonlyArray<string>).includes(protocolVersion)
    ) {
      return json(failure(null, INVALID_REQUEST, `Unsupported protocol version`), 400);
    }

    const auth = await options.authenticate(request);
    if (!auth.ok) return auth.response;
    const { id, email, name, roles, permissions } = auth.user;
    const { origin: site } = new URL(request.url);
    const userHeader = JSON.stringify({ id, email, name, roles, permissions });
    const staff = { email, today: businessDate() };
    const call: ToolContext["call"] = (rpc, payload, saidYesTo) =>
      callBackend(options.backend, userHeader, rpc, payload, saidYesTo);
    const caller: Caller = {
      scopes: auth.scopes,
      caller: staff,
      userId: id,
      permissions,
      call,
      run: (tool, args) => runRpcTool(call, staff, tool, args),
      fetch: (path, init) => {
        const headers = new Headers(init?.headers);
        headers.set(STAFF_USER_HEADER, userHeader);
        headers.set(CALLER_HEADER, "claude");
        return options.backend(
          new Request(`https://backend.internal${path}`, { ...init, headers }),
        );
      },
      fileLink: async (claims) =>
        `${site}${FILE_LINK_PATH}/${await signFileLink(options.secret, id, claims)}`,
      origin: site,
    };

    const body = decodeBody(await request.json().catch(() => undefined));
    if (Option.isNone(body)) return json(failure(null, PARSE_ERROR, "Parse error"), 400);

    const messages = Array.isArray(body.value) ? body.value : [body.value];
    const replies = await Effect.runPromise(
      Effect.forEach(
        messages,
        (raw) =>
          Option.match(decodeMessage(raw), {
            onNone: () => Effect.succeed(failure(null, INVALID_REQUEST, "Invalid request")),
            onSome: (message) => handleMessage(options, caller, message),
          }),
        { concurrency: "unbounded" },
      ),
    );
    const sent = replies.filter((reply) => reply !== undefined);
    if (sent.length === 0) return new Response(null, { status: 202 });
    return json(Array.isArray(body.value) ? sent : sent[0]);
  };
