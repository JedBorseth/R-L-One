import { isWrite, type ReadRpcName, RlOneRpcs, type RpcName } from "@rl-one/domain";
import { Tool } from "effect/ai";
import type * as JsonSchema from "effect/JsonSchema";
import type * as Rpc from "effect/rpc/Rpc";
import type * as Schema from "effect/Schema";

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

/**
 * One RL One RPC offered to MCP clients as a tool (docs/mcp.md). The tool's input schema is
 * the RPC's payload `Schema` from `packages/domain`, so the contract stays the single source
 * of truth; only the wording, and a tool's fixed arguments, are written here.
 */
export interface McpTool {
  /** The tool's name: the RPC's, unless one RPC backs several tools (`saveTaxCode`). */
  readonly name: string;
  /** The RPC it calls, as the signed-in member of staff. */
  readonly rpc: RpcName;
  /** Shown to people in Claude's tool list. */
  readonly title: string;
  /** What the model reads to decide when and how to call it. */
  readonly description: string;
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

/** Every RPC that changes something: the ones a write tool may call. */
export type WriteRpcName = Exclude<RpcName, ReadRpcName>;

/** The contract's RPC called `name`. */
export const rpcFor = (name: string): Rpc.AnyWithProps | undefined =>
  (RlOneRpcs.requests as ReadonlyMap<string, Rpc.AnyWithProps>).get(name);

interface ToolSpec {
  readonly title: string;
  readonly description: string;
  /** The tool's own name, when it isn't the RPC's. */
  readonly name?: string;
  readonly defaults?: ToolArgs;
  readonly fixed?: ToolArgs;
  readonly fields?: Readonly<Record<string, Schema.Top>>;
  readonly only?: ReadonlyArray<string>;
  readonly trim?: (result: never) => unknown;
}

/**
 * A read-only tool for the RPC `rpc`. Only RPCs that read can be named: `ReadRpcName` leaves
 * out every RPC `isWrite` counts as a write, and this throws if one is forced through, so a
 * tool marked read-only can never change a record.
 */
export const readTool = <const Name extends ReadRpcName>(rpc: Name, spec: ToolSpec): McpTool => {
  if (isWrite(rpc) || rpcFor(rpc) === undefined) {
    throw new Error(`${rpc} is not a read-only RPC, so it can't be a read-only MCP tool`);
  }
  return make(rpc, spec, false, { destructive: false, idempotent: true });
};

/**
 * A tool that changes records through the RPC `rpc`, which must be a write. The backend still
 * checks the person's permission for it, as on screen; the MCP endpoint also wants the
 * connection's `WRITE_SCOPE`.
 *
 * `destructive`: it can overwrite or take away what is there (an update, a retire, a bulk
 * price change), rather than only add. `idempotent`: calling it twice with the same
 * arguments does no more than once (an upsert does; a "raise prices by 3%" doesn't).
 */
export const writeTool = <const Name extends WriteRpcName>(
  rpc: Name,
  spec: ToolSpec & { readonly destructive: boolean; readonly idempotent: boolean },
): McpTool => {
  if (!isWrite(rpc) || rpcFor(rpc) === undefined) {
    throw new Error(`${rpc} doesn't change anything: make it a readTool`);
  }
  return make(rpc, spec, true, spec);
};

const make = (
  rpc: RpcName,
  spec: ToolSpec,
  writes: boolean,
  hints: { readonly destructive: boolean; readonly idempotent: boolean },
): McpTool => ({
  name: spec.name ?? rpc,
  rpc,
  title: spec.title,
  description: spec.description,
  defaults: spec.defaults ?? {},
  fixed: spec.fixed ?? {},
  fields: spec.fields ?? {},
  only: spec.only,
  trim: spec.trim,
  writes,
  annotations: {
    title: spec.title,
    readOnlyHint: !writes,
    destructiveHint: hints.destructive,
    idempotentHint: hints.idempotent,
    openWorldHint: false,
  },
});

/** The RPC's payload for a call with `args`: the tool's defaults under them, its fixed over. */
export const toolPayload = (
  tool: McpTool,
  args: Readonly<Record<string, unknown>>,
  caller: ToolCaller,
): Readonly<Record<string, unknown>> => ({
  ...argsFor(tool.defaults, caller),
  ...args,
  ...argsFor(tool.fixed, caller),
});

/** Whether the tool takes the payload field `key` (`only`). */
export const takes = (tool: McpTool, key: string): boolean =>
  tool.only === undefined || tool.only.includes(key);

/**
 * The tool's input: the JSON Schema of its RPC's payload in the encoded (wire) form, without
 * its fixed arguments, with those it has a default for optional, and with its typed fields in
 * place of the loose ones.
 */
export const inputSchema = (tool: McpTool): JsonSchema.JsonSchema => {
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
  const { required: _required, ...rest } = schema;
  const required = (schema.required ?? []).filter((key) => !filled.includes(key));
  // MCP requires an object schema; every payload here is a struct. Unknown arguments are
  // dropped when decoding, so say they aren't taken rather than let a typo go unnoticed.
  return {
    ...rest,
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  };
};

/** How many rows a list tool returns when Claude doesn't say: enough to choose from. */
export const PAGE = 50;

/** What every write tool's description ends with, so the model asks before it acts. */
export const CONFIRM =
  " This changes RL One: tell the person exactly what you will change and get their go-ahead first.";
