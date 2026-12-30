import { businessDate, type StaffUser } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { WRITE_SCOPE } from "../auth-options.ts";
import { type BackendFetch, callBackend } from "./backend.ts";
import { MCP_INSTRUCTIONS } from "./instructions.ts";
import { inputSchema, type McpTool, rpcFor, type ToolCaller, takes, toolPayload } from "./tool.ts";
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
  /** Defaults to `MCP_TOOLS`. */
  readonly tools?: ReadonlyArray<McpTool>;
}

/** Tool results past this many characters are refused: Claude takes about 150,000. */
const MAX_RESULT_CHARS = 100_000;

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
// Tool results

interface CallToolResult {
  readonly content: ReadonlyArray<{ readonly type: "text"; readonly text: string }>;
  readonly isError?: true;
}

const text = (value: string, isError = false): CallToolResult => ({
  content: [{ type: "text", text: value }],
  ...(isError ? { isError: true as const } : {}),
});

/** A failure from the backend, for the model to read and act on. */
const describeFailure = (error: unknown): string => {
  if (typeof error === "object" && error !== null && "_tag" in error) {
    const { _tag, ...fields } = { ...error, _tag: (error as { _tag: unknown })._tag };
    if (_tag === "Forbidden") {
      const { permission } = fields as { permission?: string };
      return `Forbidden: the signed-in person's RL One roles don't allow this (it needs the "${permission}" permission). An RL One admin can change their roles.`;
    }
    if (_tag === "Unauthorized") return "Unauthorized: sign in to RL One again.";
    // An error's `message` (why it was refused) isn't enumerable, so the spread leaves it out.
    const { message } = error as { readonly message?: unknown };
    const reason = typeof message === "string" && message !== "" ? `: ${message}` : "";
    const { message: _message, ...rest } = fields as { readonly message?: unknown };
    const detail = Object.keys(rest).length > 0 ? ` ${JSON.stringify(rest)}` : "";
    return `${String(_tag)}${reason}${detail}`;
  }
  return "RL One could not answer this call.";
};

/** What a write tool answers on a connection the person only let read. */
export const READ_ONLY_CONNECTION =
  "This RL One connection can only read: when it was connected, changes weren't allowed. " +
  "To let Claude make changes, disconnect RL One in Claude (Settings → Connectors), connect " +
  "it again and leave “Let it make changes as you” ticked on RL One's page.";

/** The member of staff a request is from, as the tools and the backend need them. */
interface Caller {
  readonly userHeader: string;
  readonly scopes: ReadonlyArray<string>;
  readonly caller: ToolCaller;
}

/**
 * Runs the tool: checks its arguments against the RPC's payload (and its typed fields), adds
 * its defaults and fixed arguments, calls the backend as the person.
 */
const callTool = (
  options: McpServerOptions,
  auth: Caller,
  tool: McpTool,
  args: Readonly<Record<string, unknown>>,
) =>
  Effect.gen(function* () {
    if (tool.writes && !auth.scopes.includes(WRITE_SCOPE)) return text(READ_ONLY_CONNECTION, true);
    // The contract's schemas need no services to decode or encode.
    const rpc = rpcFor(tool.rpc)!;
    const payloadSchema = rpc.payloadSchema as Schema.Codec<unknown, unknown>;
    const successSchema = rpc.successSchema as Schema.Codec<unknown, unknown>;
    const typedFieldsOk = Object.entries(tool.fields).every(
      ([key, schema]) =>
        args[key] === undefined ||
        Option.isSome(
          Schema.decodeUnknownOption(schema as Schema.Codec<unknown, unknown>)(args[key]),
        ),
    );
    const payload =
      typedFieldsOk && Object.keys(args).every((key) => takes(tool, key))
        ? yield* Schema.decodeUnknownEffect(payloadSchema)(
            toolPayload(tool, args, auth.caller),
          ).pipe(Effect.option)
        : Option.none();
    if (Option.isNone(payload)) {
      // A tool error rather than a protocol one, so the model can fix its arguments.
      return text(
        `Invalid arguments for ${tool.name}. Expected: ${JSON.stringify(inputSchema(tool))}`,
        true,
      );
    }
    const exit = yield* callBackend(options.backend, auth.userHeader, tool.rpc, payload.value);
    if (Exit.isFailure(exit)) {
      const error = Cause.findErrorOption(exit.cause);
      if (Option.isNone(error)) yield* Effect.logError("MCP tool call died", exit.cause);
      return text(describeFailure(Option.getOrUndefined(error)), true);
    }
    const whole = yield* Schema.encodeUnknownEffect(successSchema)(exit.value).pipe(Effect.orDie);
    const encoded = tool.trim ? tool.trim(whole as never) : whole;
    // A change that returns nothing still has to say it was made.
    const body = encoded === undefined ? JSON.stringify({ ok: true }) : JSON.stringify(encoded);
    return body.length > MAX_RESULT_CHARS
      ? text(
          `The result is too large to return (${body.length} characters). Narrow the search, or pass a smaller limit.`,
          true,
        )
      : text(body);
  });

// ---------------------------------------------------------------------------------------
// Methods

const handleMessage = (
  options: McpServerOptions,
  auth: Caller,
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
          tools: tools.map((tool) => ({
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
        return result(id, yield* callTool(options, auth, tool, call.value.arguments ?? {}));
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
    const caller: Caller = {
      userHeader: JSON.stringify({ id, email, name, roles, permissions }),
      scopes: auth.scopes,
      caller: { email, today: businessDate() },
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
