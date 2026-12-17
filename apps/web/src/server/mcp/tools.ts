import type { McpTool } from "./tool.ts";
import { CUSTOMER_TOOLS } from "./tools/customers.ts";
import { DESPATCH_TOOLS } from "./tools/despatch.ts";
import { ESTIMATING_TOOLS } from "./tools/estimating.ts";
import { ORDER_TOOLS } from "./tools/orders.ts";
import { OVERVIEW_TOOLS } from "./tools/overview.ts";
import { PRODUCTION_TOOLS } from "./tools/production.ts";
import { PURCHASING_TOOLS } from "./tools/purchasing.ts";
import { SETUP_TOOLS } from "./tools/setup.ts";
import { STOCK_TOOLS } from "./tools/stock.ts";

/**
 * Every tool RL One offers, area by area (docs/mcp.md, "Tools"). An area's file holds its
 * tools; `tool.ts` holds what a tool is.
 */
export const MCP_TOOLS: ReadonlyArray<McpTool> = [
  ...OVERVIEW_TOOLS,
  ...CUSTOMER_TOOLS,
  ...ESTIMATING_TOOLS,
  ...ORDER_TOOLS,
  ...PRODUCTION_TOOLS,
  ...PURCHASING_TOOLS,
  ...STOCK_TOOLS,
  ...DESPATCH_TOOLS,
  ...SETUP_TOOLS,
];
