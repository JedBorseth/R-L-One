import { addDays } from "../../../lib/format.ts";
import { CONFIRM, type McpTool, PAGE, readTool, type ToolCaller, writeTool } from "../tool.ts";

/** The day before today: `dueTo` is inclusive, and a line due today isn't late yet. */
const yesterday = ({ today }: ToolCaller) => addDays(today, -1);

/**
 * Sales orders, their lines and call-offs, and invoices. Left out on purpose: entering and
 * cancelling orders, order charges, and anything that changes an invoice.
 */
export const ORDER_TOOLS: ReadonlyArray<McpTool> = [
  readTool("pageSalesOrders", {
    name: "searchSalesOrders",
    title: "Find sales orders",
    description:
      "Sales orders, newest first. search matches the order number, the customer's PO, or the " +
      "customer's code or name; status is open, complete or cancelled; fromDate and toDate are " +
      "order dates, inclusive; taken true leaves cancelled orders out, as the dashboard's orders " +
      "taken does. awaitingAcknowledgement true gives the orders to acknowledge: open " +
      "ones whose acknowledgement was never sent, or that changed since (acknowledgement: " +
      "not_sent, changed). Each row has the order's value, the value still to ship and nextDueOn, " +
      "the next delivery due; use getSalesOrder for its lines. repCodes narrows it to customers " +
      'with those sales reps ("" for none; listReferenceCodes kind rep names them); dueBy gives ' +
      "open orders with a line due by that day, late ones included; stages narrows open orders " +
      "to production stages (waiting_materials, waiting_production, in_production, " +
      "ready_to_ship, part_shipped). Each row has its repCode and stage. If next isn't null " +
      "there are more: pass it as after.",
    defaults: { limit: PAGE },
  }),
  readTool("getSalesOrder", {
    title: "Get a sales order",
    description:
      "One sales order by its number (orderNo): customer, PO, who ordered it (contactName), " +
      "its quotes, special instructions, whether the " +
      "acknowledgement was sent, its lines (quantity, shipped and outstanding quantity, price, " +
      "due dates, job number), extra charges, and every change made to a line's quantity, due " +
      "date or price, newest first. A line's id is the lineId the change tools take. Call-off " +
      "schedules and staff notes are separate: listCallOffs, listOrderNotes.",
  }),
  readTool("pageOrderLines", {
    name: "listOverdueOrderLines",
    title: "List overdue order lines",
    description:
      "Late customer orders: open order lines with something left to ship whose next delivery was " +
      "due before today, most overdue first. nextDueOn is the date missed: the line's due date, or " +
      "for a line called off in instalments the first instalment not fully shipped. customerCode " +
      "or specNo narrows it. Rows give customerCode, not the name. If next isn't null there may be " +
      "more: pass it as after. For lines due today or later use listOrderLines.",
    defaults: { limit: PAGE },
    fixed: (caller) => ({
      outstandingOnly: true,
      status: "open",
      dueTo: yesterday(caller),
      offset: 0,
    }),
  }),
  readTool("pageOrderLines", {
    name: "listOrderLines",
    title: "List order lines",
    description:
      "Order lines across all orders, by next delivery date, earliest first: what is due in a " +
      "period, what a customer has outstanding, or an item's order history (specNo). Dates are " +
      "inclusive: dueFrom and dueTo apply to nextDueOn (the next call-off of a line with a " +
      "schedule, else its due date), orderedFrom and orderedTo to the order date. outstandingOnly " +
      "true keeps open lines with something left to ship; without it or status, complete and " +
      "cancelled lines come too, so give dates or a customer. If next isn't null there may be " +
      "more: pass it as after. limit above 80 can be too much to return.",
    defaults: { limit: PAGE },
    fixed: { offset: 0 },
  }),
  readTool("outstandingOrdersReport", {
    title: "Outstanding orders with stock and job progress",
    description:
      "Every open order line with something left to ship, with the customer's name, the item's " +
      "free finished stock now (freeStock; lines for the same item share it), what is left to " +
      "ship in Canadian dollars (outstandingValue), and the status of its job. includeRouting " +
      "true adds each job's steps with machine, planned day, quantity booked and whether done. " +
      "Use it for where a customer's orders are in production, what " +
      "could ship from stock, or what is part shipped (partDespatchedOnly). There is no limit and " +
      "too many rows are refused, so narrow it: the same code in customerFrom and customerTo for " +
      "one customer, or dueFrom and dueTo. These dates are the line's own due date and ignore " +
      "call-offs; for what is late use listOverdueOrderLines.",
  }),
  readTool("listCallOffs", {
    title: "List an order's call-offs",
    description:
      "The call-off schedules of one order (orderNo): for each line delivered in instalments, the " +
      "quantity ordered, scheduled, not yet scheduled and shipped, and each instalment's id, " +
      "date, quantity, customer reference, quantity shipped and still to deliver. Lines " +
      "delivered in one go are left out, so an empty list means no schedules.",
  }),
  readTool("listOrderNotes", {
    title: "List an order's notes",
    description:
      "The notes staff have left on one order (orderNo), oldest first, with who wrote each and " +
      "when. The order's own special instructions are on getSalesOrder.",
  }),
  readTool("listInvoices", {
    title: "Find invoices",
    description:
      "Invoices, manual invoices and credit notes (type invoice, manual_invoice, credit_note), " +
      "newest first, by customerCode, invoice date (from, to, inclusive), salesOrderNo, partId " +
      "(with a line for that part) or number. " +
      "status pending is raised but not issued yet, issued is sent and waiting for accounting to " +
      "post it, posted is done, void is cancelled. Amounts on credit notes are positive. RL One " +
      "doesn't record customers' payments, so it can't say what is unpaid. Page with offset.",
    defaults: { limit: PAGE },
  }),
  readTool("getInvoice", {
    title: "Get an invoice",
    description:
      "One invoice, manual invoice or credit note by its number (invoiceNo): its lines, taxes, " +
      "payment terms and the day payment is due (dueOn), delivery, and the credit notes raised " +
      "against it.",
  }),
  readTool("invoiceSummary", {
    title: "Invoicing summary",
    description:
      "Invoiced sales in totals: goods invoiced and credited per month (before tax, the last 6 " +
      "months unless months), last month up to the same day as today, this month by document type, " +
      "the customers invoiced most over those months (topCustomers of them, 10 unless given, 0 to " +
      "50), and the count, total and age in days of the oldest of what is waiting to be issued " +
      "(toIssue) and posted (awaitingPosting). Void documents never count. Someone who may not see " +
      "prices gets 0 for every amount and no customers: tell them that, not that nothing was sold.",
    defaults: ({ today }) => ({ asOf: today, months: 6, topCustomers: 10 }),
  }),
  writeTool("previewOrderLineAmendment", {
    title: "Preview an order line change",
    description:
      "Shows what amendOrderLine would do for a new quantity or dueOn, and changes nothing. " +
      "lineId is the line's id from getSalesOrder. Returns the current price and what it would be " +
      "re-priced to, the new cost price, the minimum order value if there is one, whether the job " +
      "can take the new quantity (jobQuantityCanFollow) and date (jobDueCanFollow) and why not " +
      "(jobNotes), what happens to a kit's components (kitChanges), the PO lines bought for it " +
      "with a proposed new quantity (purchaseLines), and the delivery trip the line is planned on " +
      "(plannedTrip, null for none). Lines for one item on an order share its price break: otherLines " +
      "are the order's other lines for it that the new quantity would re-price, each with its price " +
      "now and then. It needs the same rights as the change " +
      "itself, and a connection allowed to make changes.",
    destructive: false,
    idempotent: true,
  }),
  writeTool("amendOrderLine", {
    title: "Change an order line",
    description:
      "Changes an open order line's quantity or due date (dueOn). Call previewOrderLineAmendment " +
      "first and tell the person everything that moves with it. By default the line's job takes " +
      "the new quantity and date, with a kit's component jobs and held stock; send " +
      "adjustJobQuantity false or moveJobDue false to leave the job alone. A job already started " +
      "refuses a new quantity unless adjustJobQuantity is false. The days its steps are planned on " +
      "never move (replanWorksOrder does that), nor does board on order unless you list it. purchaseLines ({id, quantity} from " +
      "the preview) changes those PO lines too and needs purchasing rights; leave it out and a " +
      "back-to-back PO line for exactly the old quantity follows by itself; send [] to leave every " +
      "PO alone. The price is kept: only when the person asks, priceOption reprice (the price for " +
      "the new quantity) or set (with price). reprice also re-prices the preview's otherLines: tell the " +
      "person which and to what, and send repriceOtherLines false to keep their prices, or true to " +
      "re-price them whatever happens to this line's. While a new item's price for the line awaits " +
      "approval, changing the price needs the right to change prices. A price below the one on file " +
      "needs why in note: ask the person, never make one up. It is kept on the order and sent to the " +
      "people who approve quotes, and under the minimum margin the line keeps its price until one of " +
      "them approves (priceChanges on the answer): say so. " +
      "BelowMinimumOrderValue means the line is too small for its price break: send " +
      "acceptBelowMinimum true only if the person accepts that. The quantity can't go below what " +
      "is shipped or scheduled in call-offs, and one equal to the shipped quantity closes " +
      "the line: ask whether to close its job too (closeJob true), which cancels a job nothing was " +
      "done on and completes a started one as it stands. Then madeStock (waste or stock) says where " +
      "what it made and didn't ship goes (jobMadeQty in the preview), and BoardOnOrder means board " +
      "is on order for it: send boardPo cancel (needs purchasing rights) or keep, as they choose. " +
      "Changing the job voids its printed job sheet and tells Production: say it needs reprinting. " +
      "A line with call-offs is delivered on their dates: use setCallOffs to move them. " +
      "A line planned on a delivery trip (the preview's plannedTrip) stays on it when dueOn " +
      "changes: tell the person, and send removeFromTrip true only if they want it off the trip, " +
      "which works while the trip's status is planned. " +
      "When dueOn moves later, ask why and send dueReason: customer (they asked) and correction " +
      "(the date was wrong) make the new date the promise; board, machine, capacity, tooling, " +
      "outwork and other keep the day first promised for the on-time figures. customerTold says the customer " +
      "knows. note is more on the reason, kept in the line's history." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("updateSalesOrder", {
    title: "Change an order's PO, date, delivery or instructions",
    description:
      "Changes an order's customer PO, order date, delivery address, special instructions or who ordered it " +
      "(contactId, one of that customer's contacts from listContacts; null for nobody); what you leave " +
      'out stays. customerPo also replaces the PO on every open line, even one with its own; "" ' +
      "clears it. When the order has pendingInvoiceNos (getSalesOrder), updatePendingInvoices true " +
      "puts the PO on those invoices too, where they have none or the old one: ask first. " +
      "deliveryAddressId is one of that customer's (listDeliveryAddresses), or null for " +
      "the account address; prices don't change with it. After changing it, run " +
      "listPurchaseOrdersSentToOldAddress (runLookup) with orderNos: each PO it lists is with a " +
      "supplier who would deliver to the old address, so tell the person. specialInstructions replaces the whole text. " +
      "orderDate corrects the date it was placed, until any of it ships; the prices stay unless " +
      "repriceLines true puts the open lines on the prices on file at that date (not those typed, " +
      "rolled back or awaiting approval): ask first. " +
      "Not on a cancelled order. If the acknowledgement was sent it may need sending again." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("setCallOffs", {
    title: "Set a line's call-off schedule",
    description:
      "Replaces the whole call-off schedule of one open order line (lineId): the instalments it is " +
      "delivered in. Read it first with listCallOffs and send every instalment to keep, with its " +
      "id, dueOn, quantity and reference: one left out is deleted, a reference left out is " +
      "cleared, and an empty list removes the schedule. Leave id out for a new instalment. " +
      "Together they can't exceed the line's quantity; one already shipped against can't be " +
      "removed or cut below what was shipped. The job and the line's own due date don't change." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("addOrderNote", {
    title: "Add a note to an order",
    description:
      "Adds a staff note to an order (orderNo), under the person's name, up to 2000 characters. " +
      "Whoever plans deliveries sees it beside the order's lines. It can't be changed or removed " +
      "afterwards. For instructions that belong to the order itself use updateSalesOrder " +
      "(specialInstructions)." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
  writeTool("listOrderItems", {
    title: "Find what a customer can order",
    description:
      "Changes nothing: the items a customer may order, most recently ordered first, with their " +
      "quoted prices by quantity, usual delivery address, free finished stock and any one-off " +
      "charges due with a first order. search matches an item number, their part number or " +
      "reference, or the description. Use it to match what a customer's PO asks for.",
    defaults: { limit: PAGE },
    destructive: false,
    idempotent: true,
  }),
  writeTool("previewOrderLine", {
    title: "Preview an order line's price",
    description:
      "Changes nothing: what a new line would cost. specNo and versionNo are from listOrderItems; " +
      "give the customerCode, quantity and deliveryAddressId, and otherQuantity when other lines of the " +
      "same order take the same item (one per ship-to, say): they share its price break. Returns the price proposed and " +
      "where it comes from (when its fromQuantity is above orderQuantity, the quantity is below the " +
      "first break and the price is that break's: tell the person to check it), the other prices on file, the minimum order value and the customer's " +
      "last order of it, and itemHistory: past complaints, returns and redo jobs of the item and " +
      "its last job's notes, which the person should hear about. Use it for every line before enterSalesOrder, and compare the price with " +
      "the one on the customer's PO.",
    destructive: false,
    idempotent: true,
  }),
  writeTool("enterSalesOrder", {
    title: "Enter a sales order",
    description:
      "Enters a whole order: customerCode, customerPo, deliveryAddressId (from " +
      "listDeliveryAddresses; null or left out is the account's own address), lines and charges. " +
      "Each line has specNo, quantity and dueOn; leave price out to take the one on file. Every " +
      "line to be made raises its job, and the order can only be cancelled, never deleted. " +
      "First check the PO isn't entered already (listOrdersWithPo, with runLookup), find each " +
      "item with listOrderItems and price it with previewOrderLine. Then show the person every " +
      "line with its quantity, price and date, and anything that differs from the customer's PO. " +
      "One refused line refuses the whole order: say which and why, and don't get round it with " +
      "acceptBelowMinimum, rollBackReason or a price of your own unless they say so. When the preview " +
      "has priceCut, the price is below the one on file: ask why and send it as priceReason, and say " +
      "when needsApproval means the line starts at the price on file until a quote approver agrees. orderBoard, " +
      "sendForBoardDecision and buy also set off purchasing: only when asked. Then keep the PO " +
      "with createUploadLink or addFile (kind salesOrder)." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
  writeTool("addSalesOrderLines", {
    title: "Add lines to an order",
    description:
      "Adds lines and charges to an open order, by the same rules as enterSalesOrder: find each " +
      "item with listOrderItems, price it with previewOrderLine (with this orderNo), and show the " +
      "person the lines first. Lines already there are not touched, unless repriceOtherLines is true: " +
      "then those the preview lists as otherLines (the same item, at another break now) are re-priced. " +
      "Ask before sending it." +
      CONFIRM,
    destructive: true,
    idempotent: false,
  }),
];
