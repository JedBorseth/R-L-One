import { CONFIRM, type McpTool, PAGE, readTool, writeTool } from "../tool.ts";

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
      'tolerance is 16 (1"); 0 finds exact sizes only. Optionally for one customer code.',
    defaults: { limit: PAGE },
  }),
  readTool("searchQuotesBySize", {
    title: "Find quotes by size",
    description:
      "Quotes not yet made into items (draft, sent, won or lost) whose inside length, width " +
      "and depth are each within a tolerance of a size, closest first; a quote made into an " +
      "item is found by searchSpecsBySize instead. Sizes are whole sixteenths of an inch " +
      '(12 in = 192); the default tolerance is 16 (1"). Optionally for one customer code. ' +
      "Returns each quote's number, type, customer, title, description, date, status and " +
      "size, with no prices.",
    defaults: { limit: PAGE },
  }),
  readTool("getSpec", {
    title: "Get a spec",
    description:
      "One spec by its number (the latest version unless versionNo is given): design (style, " +
      "flute, grade, sizes), print, tooling, process route, quantities and status. A " +
      "quantity break with beforeIncrease has an approved increase to come: today's price is " +
      "beforeIncrease.priceEach, and its own priceEach starts on the until date. Prices " +
      "and costs are left out if the signed-in person may not see them.",
  }),
  readTool("listSpecSamples", {
    title: "List samples",
    description:
      "Sample requests, latest requested first: id, item (specNo and version), customer, size " +
      "(sixteenths of an inch), grade, quantity, who asked, when it is due, and the customer's " +
      "answer with who gave it and their notes. status pending means still waiting for the " +
      "customer's answer; a pending one whose dueOn has passed is late. job is the job making it " +
      "(woNo, status, made quantity, next machine); making is to_make (pending, no job raised " +
      "yet), being_made, made or sent (it has gone to the customer: sentOn, sentVia, the " +
      "tracking number in sentReference), and filters on it too. Also by specNo or customerCode.",
    defaults: { limit: PAGE },
  }),
  writeTool("replySpecSample", {
    title: "Record a sample's answer",
    description:
      "Records whether the customer approved or rejected a pending sample, by its id (from " +
      "listSpecSamples): status, who answered (repliedBy), when (repliedOn, today unless given) " +
      "and what they said (replyNotes). It is recorded once and can't be changed afterwards. " +
      "The item itself isn't changed, nor is the job making the sample." +
      CONFIRM,
    defaults: ({ today }) => ({ repliedOn: today }),
    destructive: true,
    idempotent: true,
  }),
  readTool("listQuotes", {
    title: "Find quotes",
    description:
      "Quotes, newest first, with customer, title, description, quote date, validUntil, " +
      "status (draft, sent, won, lost), approval, win rating and the price at each quantity. " +
      "Waiting for the customer's answer is status sent, less those with replacedBy set (a " +
      "requote took over); one whose validUntil has passed has expired. Filter by " +
      "customerCode, search (quote number, title, description or customer), from and to (quote " +
      "date), mine (the signed-in person's own), awaitingMyApproval (waiting for them to " +
      "approve), expired (sent, past validUntil and not requoted), repCodes (the customer's sales " +
      "rep), lostReasonCode or specNo. There is no limit to pass and only about 70 quotes " +
      "fit in an answer, so on a broad question give from and to; for counts and totals use " +
      "summarizeQuotes.",
  }),
  readTool("getQuote", {
    title: "Get a quote",
    description:
      "One quote in full: the price at each quantity, how it was worked out, notes, its " +
      "history, each time it was sent and to whom, its other versions, why it was lost, and " +
      "its open follow-up task. quoteNo is the plain number listQuotes returns, not the " +
      "reference people use (ZZ1001): find it by searching listQuotes for the reference.",
  }),
  readTool("listQuotes", {
    name: "listQuoteApprovals",
    title: "List quotes waiting for approval",
    description:
      "Every quote submitted and waiting for an approver, whoever that is, newest first: " +
      "customer, title, who wrote it, date and the price at each quantity. For only those the " +
      "signed-in person may approve, pass awaitingMyApproval true. getQuote says why each needs " +
      "approval and what was said when it was submitted (its history). Reading only: approving, " +
      "sending back or rejecting is done in RL One, on the quote.",
    fixed: { approvalStatus: "submitted" },
  }),
  readTool("pageQuoteRequests", {
    name: "listQuoteRequests",
    title: "Find quote requests",
    description:
      "What people asked us to price: who (customerCode is null for a company not on file), " +
      "what is wanted, when the price is due, who it is assigned to and the quotes started from " +
      "it. status is new, quoting, quoted or closed; open is new and quoting, what is still to " +
      "be priced. Filter by customerCode, assignedTo (a work email), unassigned, dueBefore (with " +
      "today, the late ones) or search. " +
      "Soonest due first. If next isn't null there are more: pass it as after.",
    defaults: { limit: PAGE },
  }),
  readTool("summarizeQuotes", {
    title: "Summarize quotes",
    description:
      "Counts and values of the quotes a filter matches (the same filters as listQuotes, no " +
      "row limit): drafts, sent, expired, won, and lost by reason. openCount and openValue are " +
      "sent quotes not replaced by a requote, weightedValue the same by win rating. A quote " +
      "counts at the largest of its totals. Win rate is wonCount / (wonCount + lostCount); " +
      "from and to are quote dates, not when it was won or lost. Values are 0, not blank, when " +
      "the person may not see prices.",
  }),
  writeTool("setQuoteStatus", {
    name: "markQuoteLost",
    title: "Mark a quote lost",
    description:
      "Marks a draft or sent quote lost: the customer said no or stopped answering. quoteNo is " +
      "the plain number from listQuotes. lostReasonCode comes from listReferenceCodes (kind " +
      "lost_reason) and is required when any are set up; note says who they went with or what " +
      "would have won it. It also completes the quote's open follow-up task, and takes the " +
      "quote out of approval if it was waiting. To quote the customer again, requote " +
      "it (requoteQuote, with runChange). A quote is won by converting it to an item " +
      "(convertQuote, after previewQuoteConversion), not here." +
      CONFIRM,
    fixed: { status: "lost" },
    destructive: true,
    idempotent: true,
  }),
  readTool("listCustomerPrices", {
    title: "List customer prices",
    description:
      "What a customer pays for each part on repeat orders: one price list per part, with its " +
      "currency and bands (from a quantity, price each). A band with beforeIncrease has an " +
      "approved increase to come: today's price is beforeIncrease.priceEach, and its own " +
      "priceEach starts on the until date. Pass customerCode. A list with a " +
      "deliveryAddressNumber is only for orders delivered there and comes before the default " +
      "one. Lists no longer live are left out unless includeInactive is true. An item not " +
      "ordered yet usually has no list: its quoted prices are in getSpec. Why a price changed is " +
      "in listCustomerPriceHistory.",
    defaults: { limit: PAGE },
  }),
  readTool("listCustomerPriceHistory", {
    title: "Customer price history",
    description:
      "Changes to customers' price lists, latest first: when, customer, part, the band's " +
      "starting quantity, old and new price each, and the reason. Old is null when the band was " +
      "added, new is null when it was removed. Narrow by customerCode, partId or " +
      "customerPriceId (both from listCustomerPrices).",
    defaults: { limit: PAGE },
  }),
  readTool("listStockSheets", {
    title: "Find stock sheets of a board",
    description:
      "Stock board sheets on hand of one plain board, for cutting a job or quoting from stock: " +
      "part number, sheet width and length (sheetW, sheetL in inches), free sheets (onHand), " +
      "all sheets including those held for jobs (physical) and where they are. All four fields " +
      "are required: wall SW (single) or DW (double), flute (null for any), grade such as ECT32 " +
      "or 200#, and liner kraft, white or coated. Hex (honeycomb) board is wall SW, flute HC and " +
      "grade HEX with its thickness in inches (HEX1, HEX0.625). unitCost is what a sheet cost in " +
      "CAD, null when not on file or not yours to see. Sizes with no free sheets, and special " +
      "board (wax, WRA), never show.",
  }),
  readTool("getQuoteRequest", {
    title: "Get a quote request",
    description:
      "One quote request by its number: who asked and how to reach them, what they want, who has " +
      "it, by when, and the quotes started from it.",
  }),
  writeTool("createQuoteRequest", {
    title: "Write down a quote request",
    description:
      "Records what somebody asked us to price, from an email or a call, for a person to quote. " +
      "title says it in a line; details holds everything they gave: sizes, board, print, " +
      "quantities, delivery, the date they need it. intake holds the same as fields, whichever they " +
      "gave (sizes in inches), and the quote started from it takes them. customerCode for an account on file, with " +
      "contactId from listContacts; else company, contactName, contactEmail and contactPhone. " +
      "assignedTo is who is to price it, a staff email, and tells them; left out, everyone who " +
      "quotes is told; dueOn is when by. Look in " +
      "listQuoteRequests first. Then keep the email and drawings with addFile or " +
      "createUploadLink (kind quoteRequest). It prices nothing and replies to nobody." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
  writeTool("updateQuoteRequest", {
    title: "Change a quote request",
    description:
      "Changes a quote request by its number: what it says, who has it (assignedTo, null for " +
      "nobody) or when it is due. closed true closes it with closeNote, why; false opens it " +
      "again. Only the fields given change; details replaces the whole text." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("createSpecSample", {
    title: "Ask for a sample",
    description:
      "Adds a sample request to an item (specNo, and versionNo unless the latest): quantity, dueOn " +
      "and notes on what the customer wants to see; requestedOn is today unless given. Its job is " +
      "raised separately (makeSpecSample, with runChange). For a quote with no item yet give " +
      "quoteNo in place of specNo: converting the quote puts the sample on its item." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
];
