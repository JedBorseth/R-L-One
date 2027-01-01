import { addDays } from "../../../lib/format.ts";
import { CONFIRM, type McpTool, PAGE, readTool, writeTool } from "../tool.ts";

/** Fewer than `PAGE`: a PO line is over 1,200 characters, with all the order book shows. */
const PO_LINES = 30;

/** Suppliers and their prices, purchase orders, board to order, and goods in (stock: stock.ts). */
export const PURCHASING_TOOLS: ReadonlyArray<McpTool> = [
  readTool("listSuppliers", {
    title: "Find suppliers",
    description:
      "Search supplier accounts by code, name or postcode (contains, any case). Use it to " +
      "turn a supplier's name into the account code the other tools take.",
    defaults: { limit: PAGE },
  }),
  readTool("supplierOnTime", {
    title: "Check supplier on-time deliveries",
    description:
      "How suppliers delivered against their due dates this month and last: for every supplier, " +
      "worst first, or one supplierCode. Counts purchase order lines: received (all in), judged " +
      "(those with a due date), onTime, overdue (past due and not all in, counted as late), " +
      "rate (onTime over judged, 1 = 100%), and the average calendar days late and days from " +
      "ordering to the last delivery. suppliers covers both months together.",
    defaults: ({ today }) => ({ asOf: today }),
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
      "+3% twice raises prices twice. Pass seen (each preview line's supplierMaterialId and " +
      "oldBands): it is then refused if a price has moved since. Only apply after previewSupplierPriceChange with the " +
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
  readTool("listSupplierContacts", {
    title: "List a supplier's contacts",
    description:
      "The people at one supplier, main contact first: name, job title, phone, mobile, email " +
      "and whether remittances (isRemittance), emailed purchase orders (getsPurchaseOrders) and " +
      "quote requests (getsQuoteRequests) go to them. Use it to say whom to call about a late " +
      "order. supplierCode is the account code " +
      "(listSuppliers), which also gives the supplier's own phone and purchase order email, for " +
      "a supplier with no contacts entered.",
    defaults: { limit: PAGE },
  }),
  readTool("pagePurchaseOrders", {
    title: "Find purchase orders",
    description:
      "Purchase orders, newest number first, one row each: supplier, type, order date, status, " +
      "number of lines, value (totalValue, without the noPriceLines lines nobody has priced yet), " +
      "open follow-ups and when it was printed or sent (printedAt). " +
      "search takes part of a PO number, supplier code or name, the supplier's own order number, a " +
      "job or item number, a board grade, a sheet size (48 x 96), what a line buys, or a delivery " +
      "note number. statuses are open (nothing " +
      "received), part_received, complete and cancelled; outstandingOnly keeps orders with " +
      "something still to come. Rows have no due dates or items: use pagePurchaseOrderLines for " +
      "what is late or what was bought, and getPurchaseOrder for one order in full. next is the " +
      "cursor to pass as after for more; null means that was all.",
    defaults: { limit: PAGE },
  }),
  readTool("getPurchaseOrder", {
    title: "Get a purchase order",
    description:
      "One purchase order by number: its lines (ordered, received and still to come, due date, " +
      "price, job), goods receipts, supplier follow-ups, and each time it was sent to the " +
      "supplier. A line's id is what setPurchaseOrderLineDueDate and " +
      "setPurchaseOrderLineAcknowledged take. printedAt set means the order is locked: its " +
      "lines can't be changed until someone unlocks it on its page.",
  }),
  readTool("pagePurchaseOrderLines", {
    title: "List purchase order lines",
    description:
      "Purchase order lines across all orders, earliest due first and no due date last: what is " +
      "late from suppliers, what is due in, what was bought. For overdue lines pass " +
      "outstandingOnly: true and dueTo: yesterday; for those and what is due soon, a later dueTo; " +
      "dueFrom and dueTo include their day and leave out lines with no due date. " +
      "unacknowledgedOnly keeps lines still to come that the supplier has not confirmed. Narrow " +
      "by supplierCode, buyerCode, poNo, partId, or worksOrderNo for what was bought for one job; " +
      "without outstandingOnly, complete and cancelled lines come too. Each row has outstandingQty " +
      "still to come, when it was acknowledged, and the customer, job and sales order it is for, " +
      "with that order line's own due date (linkedDueOn). next is the cursor to pass as after " +
      "for more, so a list with a next is not the full count.",
    defaults: { limit: PO_LINES },
  }),
  writeTool("setPurchaseOrderLineAcknowledged", {
    title: "Mark a purchase order line acknowledged",
    description:
      "Records that the supplier has confirmed a purchase order line (acknowledged true), or " +
      "clears that (false), which loses who recorded it and when. id is the line's id from " +
      "pagePurchaseOrderLines or getPurchaseOrder, not the PO or line number. It works on a " +
      "printed (locked) order, and changes no date: if the supplier gave another date, that is " +
      "setPurchaseOrderLineDueDate." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("updatePurchaseOrderLine", {
    name: "setPurchaseOrderLineDueDate",
    title: "Move a purchase order line's due date",
    description:
      "Changes the date a purchase order line is due (dueOn), when the supplier gives a new one. " +
      "id is the line's id from pagePurchaseOrderLines or getPurchaseOrder; null clears the date. " +
      "Refused while the order is locked (printedAt set on getPurchaseOrder: it was printed or " +
      "marked sent): someone must unlock it on its page first, and print or send it again after. " +
      "Also refused on a cancelled line. The supplier is told nothing. It changes no quantity or " +
      "price." +
      CONFIRM,
    only: ["id", "dueOn"],
    destructive: true,
    idempotent: true,
  }),
  readTool("listJobsWithoutBoard", {
    title: "List jobs whose item has no board",
    description:
      "Open jobs whose item names no board (no grade and supplier, no stock sheet) and that have " +
      "no board ordered, held or issued, earliest due first. RL One can't propose board for " +
      "these: someone must set the board on the item or order it by hand. Leaves out bought-in " +
      "items and kits. dueFrom and dueTo narrow by the job's due date. For jobs whose item does " +
      "name its board and are short of it, use listJobBoardProposals.",
  }),
  readTool("listJobBoardProposals", {
    title: "List board to order for jobs",
    description:
      "Board to order: open jobs short of board sheets, the soonest wanted first, with the sheets " +
      "needed, those already ordered, held and issued, and the order RL One proposes (sheets, " +
      "supplier, price per MSF, value), freeSheets of the job's own size left over in stock (taken off " +
      "what to order; 0 to order means hold them for the job on the screen), every supplier's price, and hints such as a price break " +
      "or a stock sheet that fits. problem says why a job can't be ordered yet. Sheet sizes are in " +
      "sixteenths, blank sizes in inches. Takes jobs due within the next 14 days, overdue ones " +
      "included, unless you pass dueTo; a long range may be too large to return, so step through " +
      "it with dueFrom and dueTo. It orders nothing: POs are raised on the Board to order screen. " +
      "Jobs cut from stock sheets are not here (listStockBoard).",
    defaults: ({ today }) => ({ dueTo: addDays(today, 14) }),
  }),
  readTool("listBoardDecisions", {
    title: "List board decisions",
    description:
      "Jobs sent for a decision on where their board comes from (stock sheets, or an order from " +
      "a supplier), newest sent first. Without arguments, the open ones: awaiting_decision " +
      "(waiting for whoever decides), decided (waiting for the office to process it) and returned " +
      "(sent back to the office with a question, in returnNote). status picks one, woNo gives " +
      "every decision for one job, and includeClosed adds processed and cancelled ones. Each has " +
      "the choice made, the sheets, the notes and who did what when.",
  }),
  readTool("listBoughtInLinesToOrder", {
    title: "List bought-in order lines to buy",
    description:
      "Customers' open order lines for bought-in items that still have something to order from " +
      "a supplier, earliest due first: quantity, what is already on POs (orderedQty), what is " +
      "left (toOrderQty), free stock that could ship instead, and the suppliers with a price on " +
      "file, cheapest first. Takes no arguments. It orders nothing.",
  }),
  readTool("listPurchaseFollowUps", {
    title: "List supplier follow-ups",
    description:
      "Things to take up with suppliers after a delivery: damaged, over_received or returned " +
      "goods or board of the wrong size or grade, or goods billed that have not come " +
      "(billed_not_received; it goes by itself when they come): ask for credit; or a line closed " +
      "short: ask them to send the rest. Each has the PO line, quantity and note. Open ones only unless you pass openOnly: false, which adds " +
      "those cleared, with who cleared them and how. Narrow by supplierCode or poNo.",
    defaults: { openOnly: true, limit: PAGE },
  }),
  writeTool("clearPurchaseFollowUp", {
    title: "Clear a supplier follow-up",
    description:
      "Marks a supplier follow-up as dealt with, under the person's name, with an optional note " +
      "of how (credit note received, the rest arrives Friday). id comes from " +
      "listPurchaseFollowUps. It can't be reopened afterwards, so only clear one the person says " +
      "is settled; one already cleared is refused." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  readTool("listGoodsReceipts", {
    title: "List goods receipts",
    description:
      "Deliveries booked in from suppliers (GRNs), newest first: GRN and PO number, supplier, " +
      "their delivery note number, date, number of lines and total quantity. Filter by " +
      "receivedFrom and receivedTo, supplierCode, poNo or partId. Rows don't name the items: " +
      "getPurchaseOrder shows what is on the PO. One with cancelledAt set was booked by mistake " +
      "and counts for nothing.",
    defaults: { limit: PAGE },
  }),
  readTool("listSupplierReturns", {
    title: "List returns to suppliers",
    description:
      "Goods sent back to suppliers, newest first: item, quantity, reason, value at the PO " +
      "price, and whether they are to send it again (expectReplacement) or the goods stayed in " +
      "stock and only a credit is claimed (retainStock). Filter by supplierCode, poNo, grnNo, " +
      "returnedFrom and returnedTo. cancelled: false leaves out the ones recorded by mistake.",
    defaults: { limit: PAGE },
  }),
  readTool("listSupplierRequests", {
    title: "List supplier quote requests",
    description:
      "Requests for a supplier to price one or more items (each an item number or a description), " +
      "newest first: items lists them, and breaks gives each item's quantities (itemSeq) " +
      "asked for, when it was sent, the reply-by date, and the prices (each per priceUnitCode, in " +
      "currencyCode) once they replied. Requests for the same things to several suppliers share a " +
      "groupNo: pass it to compare their answers. orders are the POs raised from it. Open " +
      "ones (draft and sent) only, unless you pass a status (draft, sent, replied, cancelled) or " +
      "includeClosed. Narrow by supplierCode or specNo. A reply is late when status is sent and " +
      "replyBy has passed.",
  }),
  readTool("listPurchaseInvoices", {
    title: "List supplier invoices",
    description:
      "Supplier invoices entered in RL One, newest first: number, dates, total (before tax), tax, " +
      "payable (with tax), charges, the POs billed, and variance (what was invoiced less the PO " +
      "price; above 0 is overcharged). A type of credit_note is a supplier's credit: its amounts " +
      "are below 0. Pass type for one or the other. " +
      "status is entered, or posted once accounting has keyed it. Filter by supplierCode, poNo, " +
      "invoicedFrom, invoicedTo, dueBy (what is due by a day, soonest first), or search for part of " +
      "the invoice number. RL One does not record " +
      "whether an invoice has been paid.",
    defaults: { limit: PAGE },
  }),
  readTool("listPurchaseVariances", {
    title: "List supplier price differences",
    description:
      "What suppliers billed off the PO price, by invoice date: receipt lines invoiced at another " +
      "value (kind price), extra charges such as delivery (kind charge) and credits, with the PO, the job " +
      "it was bought for, the value at the PO price, the value invoiced and the difference " +
      "(homeDifference is in CAD; above 0 the supplier billed more). Narrow by supplierCode, " +
      "invoicedFrom and invoicedTo. These differences are not in stock costs; a charge for a PO or " +
      "a job is in that job's cost.",
  }),
  readTool("listUnallocatedReceipts", {
    title: "List goods received, not yet invoiced",
    description:
      "Goods received that no supplier invoice has been matched to, oldest first, with the " +
      "quantity and value at the PO price (homeValue is in CAD). Use it for what suppliers have " +
      "still to bill us; homeValue is null on a PO in another currency with no exchange rate. Narrow by supplierCode or poNo. asOf gives the position at the end of " +
      "a past day, such as a month end; leave it out for now.",
    defaults: { limit: PAGE },
  }),
  readTool("getSupplier", {
    title: "Get a supplier",
    description:
      "One supplier by its code: address, phone, email, buyer, terms, and its board order terms " +
      "(minimum, small-order charge, how much over or under it may ship).",
  }),
  readTool("listExpectedDeliveries", {
    title: "What is coming in",
    description:
      "Purchase order lines still to come, by kind and supplier: when each is expected, whether " +
      "that is confirmed, days late, quantity and pallets still to come, the customer and job it " +
      "is for, and whether it comes after the day the job runs. to is the last day to look at " +
      "(late ones and those with no date always show): give it, or the list is too long. kinds and supplierCode narrow it.",
  }),
];
