import {
  isWrite,
  type ReadRpcName,
  RlOneRpcs,
  type RpcName,
  TaxCodeAttributes,
} from "@rl-one/domain";
import { Tool } from "effect/ai";
import type * as JsonSchema from "effect/JsonSchema";
import type * as Rpc from "effect/rpc/Rpc";
import type * as Schema from "effect/Schema";
import { WRITE_SCOPE } from "../auth-options.ts";

export { WRITE_SCOPE };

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
  /** Arguments filled in when the client leaves them out (a page size, say). */
  readonly defaults: Readonly<Record<string, unknown>>;
  /** Arguments the tool always sends (a code table's `kind`): not in its input schema. */
  readonly fixed: Readonly<Record<string, unknown>>;
  /**
   * Payload fields the RPC types loosely (a code's `attributes`) with the schema this tool
   * checks them against, shown in its input schema in their place.
   */
  readonly fields: Readonly<Record<string, Schema.Top>>;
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
  readonly defaults?: Readonly<Record<string, unknown>>;
  readonly fixed?: Readonly<Record<string, unknown>>;
  readonly fields?: Readonly<Record<string, Schema.Top>>;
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
  writes,
  annotations: {
    title: spec.title,
    readOnlyHint: !writes,
    destructiveHint: hints.destructive,
    idempotentHint: hints.idempotent,
    openWorldHint: false,
  },
});

/**
 * The tool's input: the JSON Schema of its RPC's payload in the encoded (wire) form, without
 * its fixed arguments and with its typed fields in place of the loose ones.
 */
export const inputSchema = (tool: McpTool): JsonSchema.JsonSchema => {
  const schema = Tool.getJsonSchemaFromSchema(rpcFor(tool.rpc)!.payloadSchema) as {
    readonly properties?: Readonly<Record<string, JsonSchema.JsonSchema>>;
    readonly required?: ReadonlyArray<string>;
  } & JsonSchema.JsonSchema;
  const fixed = Object.keys(tool.fixed);
  const properties = Object.fromEntries(
    Object.entries(schema.properties ?? {})
      .filter(([key]) => !fixed.includes(key))
      .map(([key, value]) => {
        const typed = tool.fields[key];
        return [key, typed === undefined ? value : Tool.getJsonSchemaFromSchema(typed)];
      }),
  );
  const { required: _required, ...rest } = schema;
  const required = (schema.required ?? []).filter((key) => !fixed.includes(key));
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
const PAGE = 50;

/** What every write tool's description ends with, so the model asks before it acts. */
const CONFIRM =
  " This changes RL One: tell the person exactly what you will change and get their go-ahead first.";

/**
 * The tools RL One offers. The reads are the lookups for turning a customer's quote and
 * drawing into a spec (customer, style, flute, board grade, similar specs, dies and plates).
 * The writes start with setup: code tables, tax codes, dies and plates, supplier prices.
 */
export const MCP_TOOLS: ReadonlyArray<McpTool> = [
  // ---- Customers and specs ------------------------------------------------------------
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

  // ---- Code tables and tax codes ------------------------------------------------------
  readTool("listReferenceCodes", {
    title: "List a code table",
    description:
      "The codes of one code table (kind), in sort order: code, description, kind-specific " +
      "attributes, active. Kinds include tax_code, rep, sales_coordinator, unit, currency, " +
      "delivery_code, zone, pallet_type, warehouse, location, reason, waste_reason, " +
      "downtime_reason, lost_reason and charge_type. Retired codes are left out unless " +
      "includeInactive is true.",
    defaults: { limit: PAGE },
  }),
  writeTool("upsertReferenceCode", {
    name: "saveTaxCode",
    title: "Add or change a tax code",
    description:
      "Adds a sales or purchase tax code, or changes one (by its code, e.g. GST, GSTPST, EXEMPT). " +
      "attributes.ratePct is the total rate in percent (5 = 5%). A combined tax lists up to 3 " +
      "components ({name, ratePct, registrationNo}) whose rates add up to ratePct; invoices " +
      "print each on its own line. attributes replaces all the code's attributes, so send every " +
      "one each time: read the code first with listReferenceCodes (kind tax_code). " +
      "Omitted description and sortOrder keep their values." +
      CONFIRM,
    fixed: { kind: "tax_code" },
    fields: { attributes: TaxCodeAttributes },
    destructive: true,
    idempotent: true,
  }),
  writeTool("setReferenceCodeActive", {
    title: "Retire or restore a code",
    description:
      "Retires a code (active false) so it is no longer offered, or restores it (active true), " +
      "in any code table (kind, as listReferenceCodes takes). Codes are never deleted; records " +
      "already using a retired code keep it." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),

  // ---- Dies and plates ----------------------------------------------------------------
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
  writeTool("createTooling", {
    title: "Add a die or plate",
    description:
      "Adds a cutting die (kind die) or print plate set (kind plate) to the tooling register. " +
      "number is the number marked on the tool (1-30 characters, unique per kind). Dies take " +
      "dieType (flatbed, rotary or jumbo) and numberUp (blanks per sheet); plates take colours " +
      "(up to 6 ink colours). length16ths and width16ths are the sheet or plate size in " +
      "sixteenths of an inch (0 = not recorded). location is where it is kept, e.g. " +
      '"Shelf 12 B". condition is good (default), worn or damaged, with conditionNote. ' +
      "Specs name their die and plate by number, so use the number the specs use." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
  writeTool("updateTooling", {
    title: "Change a die or plate",
    description:
      "Changes a die or plate by its id (from listTooling): only the fields sent change. Fields " +
      "as for createTooling. Renumbering it (number) does not change the specs that name the " +
      "old number. Setting a condition on a retired tool puts it back in use." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("retireTooling", {
    title: "Retire a die or plate",
    description:
      "Retires a die or plate by its id: it stays on record but is no longer in use. note says " +
      "why (worn out, scrapped, returned to the customer) and replaces its condition note. " +
      "Check first which specs use it (listTooling or getTooling): they keep naming it." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),

  // ---- Suppliers and supplier board prices --------------------------------------------
  readTool("listSuppliers", {
    title: "Find suppliers",
    description:
      "Search supplier accounts by code, name or postcode (contains, any case). Use it to " +
      "turn a supplier's name into the account code the other tools take.",
    defaults: { limit: PAGE },
  }),
  readTool("listSupplierMaterials", {
    title: "List supplier board prices",
    description:
      "Which suppliers sell each board grade, with their price bands (price per MSF by order " +
      "area). Filter by material id or supplier code. Prices are left out if the signed-in " +
      "person may not see costs.",
  }),
  readTool("previewSupplierPriceChange", {
    title: "Preview a supplier price change",
    description:
      "What a change to one supplier's board prices would set, without changing anything: each " +
      "covered grade's old and new price bands. method pct changes prices by value percent " +
      "(negative lowers); method amount by value per MSF in the supplier's currency. rounding " +
      "is none, nearest, up or down (to a whole unit). gradeFilter limits it to grades " +
      "containing that text, fluteCode to one flute. Always preview before applying, and show " +
      "the person the result.",
  }),
  writeTool("applySupplierPriceChange", {
    title: "Apply a supplier price change",
    description:
      "Applies a supplier board price change, with the same arguments as its preview plus a " +
      "reason (e.g. the supplier's letter of 1 Feb): replaces the price bands of every grade " +
      "it covers and keeps the old and new bands in the price history. Not idempotent: applying " +
      "+3% twice raises prices twice. Only apply after previewSupplierPriceChange with the " +
      "same arguments and the person's go-ahead on that preview." +
      CONFIRM,
    destructive: true,
    idempotent: false,
  }),
  readTool("listSupplierPriceChanges", {
    title: "List supplier price changes",
    description:
      "Supplier price changes already applied, newest first, optionally for one supplier code: " +
      "who applied what, when and why.",
  }),
  readTool("listSupplierPriceHistory", {
    title: "Supplier price history",
    description:
      "Old and new price bands of supplier board prices, newest first: for one supplier " +
      "material id, one supplier code, or one applied change id.",
  }),
];
