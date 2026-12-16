import { isWrite, type ReadRpcName, RlOneRpcs } from "@rl-one/domain";
import { Tool } from "effect/ai";
import type * as JsonSchema from "effect/JsonSchema";
import type * as Rpc from "effect/rpc/Rpc";

/**
 * One RL One RPC offered to MCP clients as a tool (docs/mcp.md). The tool is named after
 * the RPC and its input schema is the RPC's payload `Schema` from `packages/domain`, so the
 * contract stays the single source of truth; only the wording is written here.
 */
export interface McpTool {
  readonly name: ReadRpcName;
  /** Shown to people in Claude's tool list. */
  readonly title: string;
  /** What the model reads to decide when and how to call it. */
  readonly description: string;
  /** Arguments filled in when the client leaves them out (a page size, say). */
  readonly defaults: Readonly<Record<string, unknown>>;
  /** Tool annotations (MCP `ToolAnnotations`). Every tool here only reads. */
  readonly annotations: {
    readonly title: string;
    readonly readOnlyHint: true;
    readonly destructiveHint: false;
    readonly idempotentHint: true;
    readonly openWorldHint: false;
  };
}

/** The contract's RPC called `name`. */
export const rpcFor = (name: string): Rpc.AnyWithProps | undefined =>
  (RlOneRpcs.requests as ReadonlyMap<string, Rpc.AnyWithProps>).get(name);

/**
 * A read-only tool for the RPC `name`. Only RPCs that read can be named: `ReadRpcName` leaves
 * out every RPC `isWrite` counts as a write, and this throws if one is forced through, so the
 * MCP endpoint can never change a record. Write tools, when they come, get their own
 * constructor with their own annotations and checks.
 */
export const readTool = <const Name extends ReadRpcName>(
  name: Name,
  spec: {
    readonly title: string;
    readonly description: string;
    readonly defaults?: Readonly<Record<string, unknown>>;
  },
): McpTool => {
  if (isWrite(name) || rpcFor(name) === undefined) {
    throw new Error(`${name} is not a read-only RPC, so it can't be an MCP tool`);
  }
  return {
    name,
    title: spec.title,
    description: spec.description,
    defaults: spec.defaults ?? {},
    annotations: {
      title: spec.title,
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  };
};

/** The tool's input: the JSON Schema of its RPC's payload, in the encoded (wire) form. */
export const inputSchema = (tool: McpTool): JsonSchema.JsonSchema => {
  const schema = Tool.getJsonSchemaFromSchema(rpcFor(tool.name)!.payloadSchema);
  // MCP requires an object schema; every payload here is a struct. Unknown arguments are
  // dropped when decoding, so say they aren't taken rather than let a typo go unnoticed.
  return { ...schema, type: "object", additionalProperties: false };
};

/** How many rows a list tool returns when Claude doesn't say: enough to choose from. */
const PAGE = 50;

/**
 * The tools RL One offers, all read-only. These are the lookups for turning a customer's
 * quote and drawing into a spec: who the customer is, which style, flute and board grade,
 * whether a similar spec exists, and which dies and plates are on hand.
 */
export const MCP_TOOLS: ReadonlyArray<McpTool> = [
  readTool("listCustomers", {
    title: "Find customers",
    description:
      "Search customer and prospect accounts by code, name or postcode (contains, any case). " +
      "Returns each account's code, name, type, rep, credit status and status, newest first. " +
      "Use it to turn a customer's name into the account code the other tools take.",
    defaults: { limit: PAGE },
  }),
  readTool("getCustomer", {
    title: "Get a customer",
    description:
      "One customer account by its code: details, contacts, delivery addresses, terms and " +
      "settings. Contact details, prices and credit figures are left out if the signed-in " +
      "person may not see them.",
  }),
  readTool("listStyles", {
    title: "List box styles",
    description:
      "Box styles: one row per style number (mostly FEFCO codes such as 0201) and flute, with " +
      "its id, description and how its sizes and blank are worked out. Filter by style number " +
      "or flute code. Retired styles are left out unless includeRetired is true.",
  }),
  readTool("getStyle", {
    title: "Get a box style",
    description:
      "One style by its id (from listStyles), with its components (empty for a one-piece " +
      "style) and its standard process route.",
  }),
  readTool("listFlutes", {
    title: "List flutes",
    description:
      "Flute codes (B, C, E, BC, ...) with description, thickness and glue-flap allowance in " +
      "sixteenths of an inch, the board flutes they are made of, and stack height.",
  }),
  readTool("listMaterials", {
    title: "List board grades",
    description:
      "Board grades (materials): id, grade, flute, board type, description, weight (lb per " +
      "MSF), ECT and burst. Search by grade or description, or filter by flute code.",
  }),
  readTool("listSupplierMaterials", {
    title: "List supplier board prices",
    description:
      "Which suppliers sell each board grade, with their price bands. Filter by material id " +
      "or supplier code. Prices are left out if the signed-in person may not see costs.",
  }),
  readTool("listSpecs", {
    title: "Find specs",
    description:
      "Search specs (items) by spec number, customer reference, alternate reference or " +
      "description, optionally for one customer code or status. Returns each spec's number, " +
      "version, customer, description, status, style, flute, grade, inside size and blank " +
      "size (sixteenths of an inch) and stock on hand. Page with limit and offset.",
    defaults: { limit: PAGE },
  }),
  readTool("searchSpecsBySize", {
    title: "Find specs by size",
    description:
      "Specs whose inside length, width and depth are each within a tolerance of a size, " +
      "closest first. Sizes are whole sixteenths of an inch (12 in = 192); the default " +
      'tolerance is 48 (3"). Optionally for one customer code.',
    defaults: { limit: PAGE },
  }),
  readTool("getSpec", {
    title: "Get a spec",
    description:
      "One spec by its number (the latest version unless versionNo is given): design (style, " +
      "flute, grade, sizes), print, tooling, process route, quantities and status. Prices " +
      "and costs are left out if the signed-in person may not see them.",
  }),
  readTool("listTooling", {
    title: "Find dies and plates",
    description:
      "Cutting dies and print plates: id, kind, number, description, die type or colours, " +
      "number up, maker, location, condition, the specs that use them and when last used. " +
      "Search by number or description; retired tools are left out unless includeRetired is " +
      "true.",
  }),
  readTool("getTooling", {
    title: "Get a die or plate",
    description: "One cutting die or print plate by its id (from listTooling).",
  }),
];
