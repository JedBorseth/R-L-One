import { actionTools } from "./actions.ts";
import { FILE_TOOLS } from "./files.ts";
import type { McpTool } from "./tool.ts";
import { COMPLAINT_TOOLS } from "./tools/complaints.ts";
import { CUSTOMER_TOOLS } from "./tools/customers.ts";
import { DESPATCH_TOOLS } from "./tools/despatch.ts";
import { ESTIMATING_TOOLS } from "./tools/estimating.ts";
import { ORDER_TOOLS } from "./tools/orders.ts";
import { OVERVIEW_TOOLS } from "./tools/overview.ts";
import { PRODUCTION_TOOLS } from "./tools/production.ts";
import { PURCHASING_TOOLS } from "./tools/purchasing.ts";
import { RECORD_TOOLS } from "./tools/records.ts";
import { SETUP_TOOLS } from "./tools/setup.ts";
import { STOCK_TOOLS } from "./tools/stock.ts";

const NAMED_TOOLS: ReadonlyArray<McpTool> = [
  ...OVERVIEW_TOOLS,
  ...RECORD_TOOLS,
  ...FILE_TOOLS,
  ...CUSTOMER_TOOLS,
  ...COMPLAINT_TOOLS,
  ...ESTIMATING_TOOLS,
  ...ORDER_TOOLS,
  ...PRODUCTION_TOOLS,
  ...PURCHASING_TOOLS,
  ...STOCK_TOOLS,
  ...DESPATCH_TOOLS,
  ...SETUP_TOOLS,
];

/** Every tool RL One offers (docs/mcp.md, "Tools"). */
export const MCP_TOOLS: ReadonlyArray<McpTool> = [...NAMED_TOOLS, ...actionTools(NAMED_TOOLS)];
