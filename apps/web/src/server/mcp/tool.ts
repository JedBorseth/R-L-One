import {
  canCall,
  isSave,
  isWrite,
  NeedsConfirming,
  type Permission,
  type ReadRpcName,
  RlOneRpcs,
  type RpcName,
} from "@rl-one/domain";
import { Tool } from "effect/ai";
import type * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import type * as JsonSchema from "effect/JsonSchema";
import type * as Rpc from "effect/rpc/Rpc";
import type * as Schema from "effect/Schema";
import type { FileLinkClaims } from "./file-links.ts";
import type { CallToolResult } from "./result.ts";

/** Who is calling, and the day it is for them: what a tool may fill in by itself. */
export interface ToolCaller {
  /** Their staff email: whose CRM tasks "mine" are. */
  readonly email: string;
  /** Today at the plant (`businessDate`), "YYYY-MM-DD": Claude's own clock is UTC. */
  readonly today: string;
}

/** Arguments a tool fills in, some of them from who is calling and when. */
export type ToolArgs =
  | Readonly<Record<string, unknown>>
  | ((caller: ToolCaller) => Readonly<Record<string, unknown>>);

const argsFor = (args: ToolArgs, caller: ToolCaller) =>
  typeof args === "function" ? args(caller) : args;

/** Nobody in particular, to ask a tool which arguments it fills in. */
const ANY_CALLER: ToolCaller = { email: "nobody@example.com", today: "2000-01-03" };

/** The names of the arguments `args` fills in, whoever is calling. */
const argNames = (args: ToolArgs) => Object.keys(argsFor(args, ANY_CALLER));

/** What every tool has, however it does its work. */
interface ToolBase {
  /** The tool's name: the RPC's, unless one RPC backs several tools (`saveTaxCode`). */
  readonly name: string;
  /** Shown to people in Claude's tool list. */
  readonly title: string;
  /** What the model reads to decide when and how to call it. */
  readonly description: string;
  /** Whether it changes records: it then needs the connection's `WRITE_SCOPE`. */
  readonly writes: boolean;
  /** Tool annotations (MCP `ToolAnnotations`): hints for the client, not a guarantee. */
  readonly annotations: {
    readonly title: string;
    readonly readOnlyHint: boolean;
    readonly destructiveHint: boolean;
    readonly idempotentHint: boolean;
    readonly openWorldHint: false;
  };
}

/** What a tool that isn't one RPC (`CustomTool`) works with: everything as the caller. */
export interface ToolContext {
  readonly caller: ToolCaller;
  readonly userId: string;
  readonly permissions: ReadonlyArray<Permission>;
  /** Calls an RPC as the caller, checked and redacted by the backend as for any tool. */
  readonly call: (
    rpc: RpcName,
    payload: Readonly<Record<string, unknown>>,
    saidYesTo?: ReadonlyArray<string>,
  ) => Effect.Effect<Exit.Exit<unknown, unknown>>;
  /** Runs `tool` with `args` exactly as if it had been called by name. */
  readonly run: (
    tool: RpcTool,
    args: Readonly<Record<string, unknown>>,
  ) => Effect.Effect<CallToolResult>;
  /** Fetches a path of the backend (`/files/...`) as the caller. */
  readonly fetch: (path: string, init?: RequestInit) => Promise<Response>;
  /** A short-lived address for one file (`file-links.ts`), open to whoever holds it. */
  readonly fileLink: (claims: FileLinkClaims) => Promise<string>;
  /** This site's address, for links to its pages. */
  readonly origin: string;
}

/** A tool that isn't one RPC: files, and the catalogue of everything else (`actions.ts`). */
export interface CustomTool extends ToolBase {
  /** Its arguments: a struct. */
  readonly input: Schema.Top;
  /** Whether someone holding `permissions` is offered it. */
  readonly offeredTo: (permissions: ReadonlyArray<Permission>) => boolean;
  /** Runs it with arguments already checked against `input`. */
  readonly run: (args: never, context: ToolContext) => Effect.Effect<CallToolResult>;
}

/** A tool offered to MCP clients (docs/mcp.md). */
export type McpTool = RpcTool | CustomTool;

/** Whether `tool` is one RPC. */
export const isRpcTool = (tool: McpTool): tool is RpcTool => "rpc" in tool;

/**
 * Whether someone holding `permissions` is shown `tool`. Only to spare them tools their roles
 * would refuse: the backend checks every call whatever is listed here.
 */
export const isOfferedTo = (tool: McpTool, permissions: ReadonlyArray<Permission>): boolean =>
  isRpcTool(tool) ? canCall(permissions, tool.rpc) : tool.offeredTo(permissions);

/**
 * One RL One RPC offered to MCP clients as a tool. The tool's input schema is
 * the RPC's payload `Schema` from `packages/domain`, so the contract stays the single source
 * of truth; only the wording, and a tool's fixed arguments, are written here.
 */
export interface RpcTool extends ToolBase {
  /** The RPC it calls, as the signed-in member of staff. */
  readonly rpc: RpcName;
  /**
   * Arguments filled in when the client leaves them out (a page size, today's date). One the
   * RPC requires is then optional in the tool's input schema.
   */
  readonly defaults: ToolArgs;
  /** Arguments the tool always sends (a code table's `kind`): not in its input schema. */
  readonly fixed: ToolArgs;
  /**
   * Payload fields the RPC types loosely (a code's `attributes`) with the schema this tool
   * checks them against, shown in its input schema in their place.
   */
  readonly fields: Readonly<Record<string, Schema.Top>>;
  /**
   * The only payload fields the tool takes, when the RPC takes more than it should offer (a
   * price, on a tool for moving a date). Undefined: all of them.
   */
  readonly only: ReadonlyArray<string> | undefined;
  /**
   * Cuts a result down before it goes to Claude, for an RPC with no limit of its own (a screen
   * shows it all). What it leaves out it must say, so Claude never takes a part for the whole.
   */
  readonly trim: ((result: never) => unknown) | undefined;
}

/** Every RPC that changes something: the ones a write tool may call. */
export type WriteRpcName = Exclude<RpcName, ReadRpcName>;

/** The contract's RPC called `name`. */
export const rpcFor = (name: string): Rpc.AnyWithProps | undefined =>
  (RlOneRpcs.requests as ReadonlyMap<string, Rpc.AnyWithProps>).get(name);

const mayFailWith = (schema: unknown, error: unknown): boolean =>
  schema === error ||
  ((schema as { readonly members?: ReadonlyArray<unknown> }).members ?? []).some((member) =>
    mayFailWith(member, error),
  );

/** Whether `tool` may ask "Is that right?" before it saves (docs/surprising-numbers.md). */
const mayAsk = (tool: RpcTool): boolean =>
  mayFailWith(rpcFor(tool.rpc)!.errorSchema, NeedsConfirming);

/** The argument that answers it, beside the RPC's own. */
export const SAID_YES_TO = "saidYesTo";
const saidYesToSchema: JsonSchema.JsonSchema = {
  type: "array",
  items: { type: "string" },
  description:
    "Only after this call was refused with NeedsConfirming: the question, word for word, once the person has read it and said yes.",
};

/** A call's arguments without its yes, and the questions that answers; null when it is no list. */
export const splitSaidYes = (tool: RpcTool, args: Readonly<Record<string, unknown>>) => {
  if (args[SAID_YES_TO] === undefined || !mayAsk(tool)) return { args, saidYesTo: [] };
  const { [SAID_YES_TO]: said, ...rest } = args;
  const saidYesTo =
    Array.isArray(said) && said.every((q) => typeof q === "string")
      ? (said as ReadonlyArray<string>)
      : null;
  return { args: rest, saidYesTo };
};

/** How a tool is described, before its hints and what every change's description ends with. */
interface ToolSpec {
  readonly title: string;
  readonly description: string;
  /**
   * Whether it can overwrite or take away what is there (an update, a retire, a bulk price
   * change), rather than only add: a change can, unless this says not.
   */
  readonly destructive?: boolean;
  /**
   * Whether calling it twice with the same arguments does no more than once: an upsert does, a
   * "raise prices by 3%" doesn't. It does unless this says not.
   */
  readonly idempotent?: boolean;
}

/** What `spec` makes of a tool. One that saves asks the person first; a preview only `writes`. */
const described = (spec: ToolSpec, writes: boolean, saves = writes) => ({
  title: spec.title,
  description: spec.description + (saves ? CONFIRM : ""),
  annotations: {
    title: spec.title,
    readOnlyHint: !writes,
    destructiveHint: spec.destructive ?? saves,
    idempotentHint: spec.idempotent ?? true,
    openWorldHint: false,
  } as const,
});

interface RpcToolSpec extends ToolSpec, Partial<Pick<RpcTool, "defaults" | "fixed" | "fields">> {
  /** The tool's own name, when it isn't the RPC's. */
  readonly name?: string;
  readonly only?: ReadonlyArray<string>;
  readonly trim?: (result: never) => unknown;
}

/**
 * A read-only tool for the RPC `rpc`. Only RPCs that read can be named: `ReadRpcName` leaves
 * out every RPC `isWrite` counts as a write, and this throws if one is forced through, so a
 * tool marked read-only can never change a record.
 */
export const readTool = (rpc: ReadRpcName, spec: RpcToolSpec): RpcTool => {
  if (isWrite(rpc) || rpcFor(rpc) === undefined) {
    throw new Error(`${rpc} is not a read-only RPC, so it can't be a read-only MCP tool`);
  }
  return make(rpc, spec);
};

/**
 * A tool that changes records through the RPC `rpc`, which must be a write. The backend still
 * checks the person's permission for it, as on screen; the MCP endpoint also wants the
 * connection's `WRITE_SCOPE`.
 */
export const writeTool = (rpc: WriteRpcName, spec: RpcToolSpec): RpcTool => {
  if (!isWrite(rpc) || rpcFor(rpc) === undefined) {
    throw new Error(`${rpc} doesn't change anything: make it a readTool`);
  }
  return make(rpc, spec);
};

/** A `writeTool` that only adds something, and adds it again each time it is called. */
export const addTool = (rpc: WriteRpcName, spec: RpcToolSpec): RpcTool =>
  writeTool(rpc, { ...spec, destructive: false, idempotent: false });

/**
 * A tool for `rpc`, unchecked: `readTool` and `writeTool` say which RPCs may be which. One that
 * takes a limit gives a page's rows when Claude doesn't say.
 */
export const make = (rpc: RpcName, { defaults = {}, ...spec }: RpcToolSpec): RpcTool => {
  const payload = rpcFor(rpc)!.payloadSchema as { readonly fields?: Record<string, unknown> };
  const writes = isWrite(rpc);
  return {
    name: spec.name ?? rpc,
    rpc,
    ...described(spec, writes, isSave(rpc)),
    defaults: (caller) => ({
      ...("limit" in (payload.fields ?? {}) ? { limit: PAGE } : {}),
      ...argsFor(defaults, caller),
    }),
    fixed: spec.fixed ?? {},
    fields: spec.fields ?? {},
    only: spec.only,
    trim: spec.trim,
    writes,
  };
};

/** A tool that isn't one RPC: `run` takes what `input` decodes. */
export const customTool = <Input extends Schema.Top>({
  name,
  writes,
  offeredTo,
  input,
  run,
  ...spec
}: ToolSpec & {
  readonly name: string;
  readonly writes: boolean;
  readonly offeredTo: CustomTool["offeredTo"];
  readonly input: Input;
  readonly run: (args: Input["Type"], context: ToolContext) => Effect.Effect<CallToolResult>;
}): CustomTool => ({ name, writes, offeredTo, input, run, ...described(spec, writes) });

/** The RPC's payload for a call with `args`: the tool's defaults under them, its fixed over. */
export const toolPayload = (
  tool: RpcTool,
  args: Readonly<Record<string, unknown>>,
  caller: ToolCaller,
): Readonly<Record<string, unknown>> => ({
  ...argsFor(tool.defaults, caller),
  ...args,
  ...argsFor(tool.fixed, caller),
});

/** Whether the tool takes the payload field `key` (`only`). */
export const takes = (tool: RpcTool, key: string): boolean =>
  tool.only === undefined || tool.only.includes(key);

/** The JSON Schema of an MCP tool's input, which must be an object that takes nothing extra. */
const objectSchema = (schema: JsonSchema.JsonSchema): JsonSchema.JsonSchema => ({
  ...schema,
  type: "object",
  properties: schema.properties ?? {},
  additionalProperties: false,
});

/**
 * The tool's input: for one that isn't one RPC its own schema; else the JSON Schema of its RPC's payload in the encoded (wire) form, without
 * its fixed arguments, with those it has a default for optional, and with its typed fields in
 * place of the loose ones.
 */
export const inputSchema = (tool: McpTool): JsonSchema.JsonSchema => {
  if (!isRpcTool(tool)) return objectSchema(Tool.getJsonSchemaFromSchema(tool.input));
  const schema = Tool.getJsonSchemaFromSchema(rpcFor(tool.rpc)!.payloadSchema) as {
    readonly properties?: Readonly<Record<string, JsonSchema.JsonSchema>>;
    readonly required?: ReadonlyArray<string>;
  } & JsonSchema.JsonSchema;
  const fixed = argNames(tool.fixed);
  const filled = [...fixed, ...argNames(tool.defaults)];
  const properties = Object.fromEntries(
    Object.entries(schema.properties ?? {})
      .filter(([key]) => !fixed.includes(key) && takes(tool, key))
      .map(([key, value]) => {
        const typed = tool.fields[key];
        return [key, typed === undefined ? value : Tool.getJsonSchemaFromSchema(typed)];
      }),
  );
  if (mayAsk(tool)) properties[SAID_YES_TO] = saidYesToSchema;
  const { required: _required, ...rest } = schema;
  const required = (schema.required ?? []).filter((key) => !filled.includes(key));
  return objectSchema({ ...rest, properties, ...(required.length > 0 ? { required } : {}) });
};

/** How many rows a list tool returns when Claude doesn't say: enough to choose from. */
export const PAGE = 50;

/** What every write tool's description ends with, so the model asks before it acts. */
export const CONFIRM =
  " This changes RL One: tell the person exactly what you will change and get their go-ahead first.";
