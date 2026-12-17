import { type McpTool, PAGE, readTool } from "../tool.ts";

/** Box styles, board grades, specs, samples and quotes. */
export const ESTIMATING_TOOLS: ReadonlyArray<McpTool> = [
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
];
