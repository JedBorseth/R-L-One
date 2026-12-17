import { CONFIRM, type McpTool, readTool, writeTool } from "../tool.ts";

/** Jobs, the plan, machines and crew, production reports, dies and plates. */
export const PRODUCTION_TOOLS: ReadonlyArray<McpTool> = [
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
];
