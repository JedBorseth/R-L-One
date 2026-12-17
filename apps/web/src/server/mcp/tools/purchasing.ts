import { CONFIRM, type McpTool, PAGE, readTool, writeTool } from "../tool.ts";

/** Suppliers and their prices, purchase orders, board to order, goods in, and stock. */
export const PURCHASING_TOOLS: ReadonlyArray<McpTool> = [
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
