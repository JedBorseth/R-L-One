import { CONFIRM, type McpTool, PAGE, readTool, writeTool } from "../tool.ts";

/** Stock: parts and their figures, pallets, movements, minimums and stock sheets to re-order. */
export const STOCK_TOOLS: ReadonlyArray<McpTool> = [
  readTool("pageParts", {
    title: "Find stock parts",
    description:
      "Stock parts with how much there is, by part number: physical (on hand), allocated (held " +
      "for jobs), free (physical less allocated), onOrder from suppliers, minimum and re-order " +
      "level. kind is finished (customers' boxes; the part number is the item number), board " +
      "(sheets), roll (chipboard, in pounds) or other. search takes part of the part number or " +
      "description; stockBoardOnly keeps stock sheet sizes, inStockOnly parts with stock, " +
      "customerCode one customer's boxes. Board sizes are in sixteenths of an inch (deckle is " +
      "width, chop is length). The id is the partId other stock tools take. next is the cursor " +
      "to pass as after for more; null means that was all.",
    defaults: { limit: PAGE },
  }),
  readTool("listPallets", {
    title: "List pallets",
    description:
      "Pallets with stock on them, newest first: part, quantity, location, and the job each is " +
      "held for (worksOrderNo; null is free stock). Filter by partId, worksOrderNo, " +
      "locationCode, stockClass (finished or material), or freeOnly. boardToIssue keeps board " +
      "that has arrived for a job with no board issued yet: board in and waiting to go to the " +
      "machine. includeClosed adds emptied pallets.",
    defaults: { limit: PAGE },
  }),
  readTool("locationStock", {
    title: "Find where stock is",
    description:
      "Stock added up per part and location: pallets, physical, allocated to jobs and free. Use " +
      "it for where a part is (search takes part of its number or description) or what is in one " +
      "place (locationCode). Also filters by partId, customerCode and stockClass (finished or " +
      "material). For each pallet on its own, use listPallets.",
    defaults: { limit: PAGE },
  }),
  readTool("listStockMovements", {
    title: "List stock movements",
    description:
      "The stock audit, newest first: every change to a part's stock, with the quantity in " +
      "(positive) or out (negative), the reason and reference, and the part's stock after it. " +
      "Use it for why a stock figure changed. Filter by partId (from pageParts), palletId, from " +
      "and to (days, both included), or type: goods_receipt, production_receipt, despatch_issue, " +
      "material_issue, material_return, adjustment, transfer_out, transfer_in, stocktake, " +
      "customer_return and others.",
    defaults: { limit: PAGE },
  }),
  readTool("minimumStockList", {
    title: "List parts below minimum stock",
    description:
      "Parts with a minimum or re-order level that are due a re-order, by part number, with " +
      "physical, free, on order for stock (not for a job), what open orders or jobs need " +
      "(required) and the shortfall. mode picks the figure checked: available (free plus on order, and for board less what open jobs still need; used unless you say), " +
      "physical, or availableLessOrders (less what is required with no stock held or on order for it); all lists every part with a " +
      "level, due or not. Filter by kind, customerCode, styleNo, or partFrom and partTo. For " +
      "board sheets listStockBoard adds suppliers and prices.",
  }),
  readTool("listStockBoard", {
    title: "List stock sheets to re-order",
    description:
      "Board sheet sizes kept in stock for any job that are due a re-order: on hand, set aside, " +
      "allocated, on order, required by open jobs, available (on hand plus on order less " +
      "required; below 0 open jobs are short, shortFor says which, and a custom size is listed " +
      "too) against the minimum and re-order level, level " +
      "(below_min or reorder), the sheets to order to get back up (reorderSheets), and each " +
      "supplier's price for them with the one proposed (suppliers is empty for someone who may " +
      "not see costs). Sizes are in sixteenths of an inch. " +
      "Pass toReorderOnly: false for every size, which may be too large to return: for one size " +
      "or grade, use pageParts. It orders nothing: POs are raised on the Board inventory screen.",
    defaults: { toReorderOnly: true },
  }),
  readTool("reviewStockBoardOrder", {
    title: "Review a stock sheet order",
    description:
      "Works out an order of stock sheets without placing it, as the Board inventory re-order panel " +
      "shows it. Send lines of partId (from listStockBoard), supplierCode and quantity in " +
      "sheets (and pricePerMsf to override the supplier's price); poNo counts that board PO's " +
      "other lines to its total. Each line gets its MSF, the price tier it lands in, the next " +
      "cheaper break (sheets to reach it, saving per MSF and on the order), weeks of cover now " +
      "and after at its usage, whether it goes past the size's maximum weeks of cover, and " +
      "options side by side: suggested from usage (lead time plus target weeks), the next " +
      "break and the re-order level. Each supplier's PO gets its total MSF against the " +
      "supplier's minimum. Money is null for someone who may not see costs. Orders nothing.",
  }),
  writeTool("setStockBoardSettings", {
    title: "Set a stock sheet size's re-order settings",
    description:
      "Sets a stock sheet size's minimum and re-order level (sheets), target weeks of cover to " +
      "order (coverWeeks) and maximum weeks of cover (maxCoverWeeks), null for the supplier's, " +
      "and sheets per bundle or pallet (orderMultiple), null for none. A field left out stays " +
      "as it is. listStockBoard's suggestedMinStock and suggestedReorderLevel are levels " +
      "worked out from usage. Orders nothing." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  readTool("customerStockStatus", {
    title: "Customer stock against orders",
    description:
      "One customer's finished stock against their open orders, per part: physical, allocated, " +
      "free, still to make on open jobs (inProduction), outstanding on orders (ordered), balance " +
      "(physical less ordered; negative is short) and each order line with its due date. Use it " +
      "for whether we can ship what a customer wants from stock. Always pass customerCode: " +
      "every customer at once is too large. orderedOnly leaves out parts with no open order.",
  }),
  readTool("finishedStockCover", {
    title: "Finished stock cover",
    description:
      "Finished items kept in stock: free, on order and still to make for stock, used a week " +
      "over 4, 13 and 52 weeks, weeks of cover, minimum, re-order level and maximum, and how " +
      "many to make (suggestedQty). By default only items below minimum, due to re-order or " +
      "over their maximum; show all lists every stocked item.",
  }),
  writeTool("updatePart", {
    name: "setPartMinimums",
    title: "Set a part's minimum stock",
    description:
      "Sets a stock part's minimum stock and re-order level: send id (from pageParts), minStock " +
      "and reorderLevel, in the part's own unit; one left out stays as it is, and 0 turns it off. " +
      "A finished part can also have a maximum, maxStock (null turns it off). " +
      "It does not change how much is in stock, and orders nothing." +
      CONFIRM,
    only: ["id", "minStock", "reorderLevel", "maxStock"],
    destructive: true,
    idempotent: true,
  }),
  readTool("getPart", {
    title: "Get a stock part",
    description:
      "One stock part by its id (from pageParts): on hand, free, held and on order, minimum and " +
      "re-order level, and every pallet with its place and quantity.",
  }),
];
