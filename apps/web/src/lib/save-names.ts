import { tripLabel } from "@rl-one/domain";

/**
 * What a save is called once its screen is gone: "Order 300580 was not cancelled". It is read from
 * the RPC's name and what was sent, so a new one has a name by itself. One that carries no number
 * staff know is named by the page it was made on.
 */

/** How a save ends, where "-ed" on its first word is wrong or says less than staff do. */
const DONE: Record<string, string> = {
  amend: "changed",
  ask: "sent",
  cancel: "cancelled",
  clone: "copied",
  copy: "copied",
  decide: "saved",
  deliver: "marked delivered",
  duplicate: "copied",
  edit: "changed",
  flag: "flagged",
  hold: "put on hold",
  keep: "kept",
  log: "saved",
  make: "made",
  plan: "planned",
  rate: "saved",
  replan: "planned again",
  reply: "saved",
  roll: "put back",
  send: "sent",
  set: "saved",
  settle: "settled",
  split: "split",
  stop: "stopped",
  submit: "sent for approval",
  subscribe: "turned on",
  take: "taken back",
  transfer: "moved",
  undo: "undone",
  unplan: "taken off the plan",
  unsubscribe: "turned off",
  update: "saved",
  upsert: "saved",
  void: "voided",
  withdraw: "withdrawn",
};
const doneWord = (verb: string) =>
  DONE[verb] ?? (verb.endsWith("e") ? `${verb}d` : `${verb}ed`).replace(/([^aeiou])yed$/, "$1ied");

/** Where the name says something else than what is done: what, how it ends, and how it joins. */
const SAID: Record<string, readonly [what: string, done: string, joins?: string]> = {
  archiveOldSpecs: ["Items", "archived"],
  askOtherSuppliers: ["Other suppliers", "asked"],
  askStaff: ["Question", "sent"],
  bookProductionToStock: ["Production", "booked to stock"],
  bookToStock: ["Goods", "booked to stock"],
  changeOrderLineItem: ["Item", "put on the order line"],
  closeOrderLineShort: ["Order line", "closed short"],
  closeOutJob: ["Job", "closed out"],
  closeStaffAsk: ["Question", "closed"],
  convertProspect: ["Prospect", "converted"],
  createCreditOnAccount: ["Credit", "created"],
  deliverSheetRequest: ["Sheets", "marked delivered"],
  enterBackToBackOrder: ["Order", "entered"],
  holdFreeBoardForJob: ["Board", "held"],
  issueMaterial: ["Board", "issued"],
  markQuoteAiReviewed: ["AI check", "marked reviewed"],
  markRackTrim: ["Trim", "marked on the rack"],
  markSpecAiReviewed: ["AI check", "marked reviewed"],
  mergeCustomers: ["Customer", "merged"],
  moveRestOfTrip: ["Rest of the stops", "moved"],
  moveToTrim: ["Sheets", "moved to trim"],
  moveTrimToRack: ["Trim", "moved to the rack"],
  orderDeliveryLane: ["Delivery order", "saved"],
  processBoardDecision: ["Board decision", "saved"],
  raiseLineOrder: ["PO", "raised"],
  raiseSpecVersion: ["New version", "raised"],
  receiveSupplierDelivery: ["Goods", "received", "from"],
  recordCustomerTold: ["Customer told", "saved"],
  recordDeliveryWithoutTrip: ["Delivery", "recorded"],
  recordNotDelivered: ["Failed delivery", "recorded"],
  recordPurchaseOrderSent: ["Sending", "recorded"],
  recordSupplierRequestSent: ["Sending", "recorded"],
  refreshFxRate: ["Exchange rate", "refreshed"],
  replySpecSample: ["Sample reply", "saved"],
  rescheduleArrears: ["Late jobs", "moved"],
  returnToSupplier: ["Return to the supplier", "saved"],
  reverseMaterialIssue: ["Board issue", "reversed"],
  rollBackOrderLinePrices: ["Order line prices", "put back"],
  sendForBoardDecision: ["Board question", "sent"],
  setBoardStopDone: ["Board stop", "saved"],
  setDespatchBlind: ["Blind setting", "saved"],
  setDieTypeRetired: ["Die type", "saved"],
  setDriverActive: ["Driver", "saved"],
  setExpectedDeliveryEta: ["Expected date", "saved"],
  setFloorProblemsOn: ["Floor problems", "saved"],
  setPurchaseOrderSupplierNo: ["Supplier's order number", "saved"],
  setReferenceCodeActive: ["Code", "saved"],
  setSheetRequestsOn: ["Sheet requests", "saved"],
  setStaffDisabled: ["Staff sign-in", "saved"],
  setStopCalled: ["Stop", "marked called"],
  setTruckActive: ["Truck", "saved"],
  takeBackQuoteApproval: ["Approval", "taken back"],
  takeOffEmptyPallets: ["Empty pallets", "taken off"],
  takeSheetRequest: ["Sheet request", "taken"],
  undoInvoicesPosted: ["Posting", "undone"],
  undoPurchaseInvoicesPosted: ["Posting", "undone"],
  upsertReferenceCode: ["Code", "saved"],
  useStockBoardForJob: ["Stock board", "saved"],
};

/** A record type's name in the contract, as staff call it. */
const NOUNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bpurchase order(s?)\b/g, "PO$1"],
  [/\bsales order\b/g, "order"],
  [/\bstock works order\b/g, "stock job"],
  [/\bworks order(s?)\b/g, "job$1"],
  [/\bdraft despatch\b/g, "draft BOL"],
  [/\bdespatch\b/g, "BOL"],
  [/\bspec version\b/g, "item"],
  [/\bspec sample\b/g, "sample"],
  [/\bspec(s?)\b/g, "item$1"],
  [/\b(?:manual|issued|pending) invoice\b/g, "invoice"],
  [/\bcustomer return\b/g, "return"],
  [/\bgoods receipt\b/g, "receipt"],
  [/\bcrm task\b/g, "task"],
  [/\bmaterial\b/g, "board grade"],
  [/\bcad\b/g, "CAD"],
  [/\b(job )?operation(s?)\b/g, "$1step$2"],
  [/\bquick books\b/g, "QuickBooks"],
  [/\bmin\b/g, "minimum"],
  [/\bqty\b/g, "quantity"],
  [/\bpo\b/g, "PO"],
  [/\bai\b/g, "AI"],
];
const plainNoun = (words: string) =>
  NOUNS.reduce((name, [contract, staff]) => name.replace(contract, staff), words);

interface Known {
  /** What staff call the record, "order", and how it is written with its number. */
  readonly noun: string;
  readonly write?: (value: string) => string;
  /** How the RPC's own words for it begin, left out of what is on it: an order's "order note". */
  readonly starts?: RegExp;
  /** "the contact *for* customer ZZ1", "the note *on* order 5". */
  readonly joins?: string;
}
const FOR = { joins: "for" } as const;
/** The numbers and codes staff know a record by, the nearest one first. */
const KNOWN: ReadonlyArray<readonly [key: string, known: Known]> = [
  ["complaintNo", { noun: "complaint" }],
  ["returnNo", { noun: "return", starts: /^(?:customer )?return / }],
  ["draftNo", { noun: "draft BOL" }],
  ["invoiceNo", { noun: "invoice", starts: /^invoice / }],
  ["creditNoteNo", { noun: "credit note", starts: /^credit / }],
  ["despatchNo", { noun: "BOL", starts: /^(?:despatch|delivery) / }],
  ["grnNo", { noun: "receipt" }],
  ["requestNo", { noun: "request" }],
  ["poNo", { noun: "PO", starts: /^purchase order / }],
  ["woNo", { noun: "job", starts: /^(?:works order|job) (?!sheet)/ }],
  ["orderNo", { noun: "order", starts: /^(?:sales )?order / }],
  ["salesOrderNo", { noun: "order" }],
  ["specNo", { noun: "item", starts: /^(?:spec|item) / }],
  ["tripNo", { noun: "trip", starts: /^trip /, write: (no) => tripLabel(Number(no)) }],
  ["palletId", { noun: "pallet", write: (id) => `P${id}` }],
  ["customerCode", { noun: "customer", starts: /^customer /, ...FOR }],
  ["supplierCode", { noun: "supplier", starts: /^supplier /, ...FOR }],
  ["machineCode", { noun: "machine", starts: /^machine /, ...FOR }],
];

const QUOTE: Known = { noun: "quote", starts: /^quote / };
/** What makes a record new: it is not the one whose page it was made on. */
const MAKES: ReadonlySet<string> = new Set(["add", "create", "duplicate", "enter", "raise"]);

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
const isSaid = (value: unknown): value is string | number =>
  typeof value === "number" || (typeof value === "string" && value.trim() !== "");
const isMany = (noun: string) => /[^su]s$/.test(noun) && noun !== "QuickBooks";

/** The record a save is about: "order 300580", "invoices 7001 and 7002". */
const recordIn = (sent: Record<string, unknown>) => {
  for (const [key, known] of KNOWN) {
    const write = known.write ?? String;
    if (isSaid(sent[key])) {
      return { known, many: false, name: `${known.noun} ${write(String(sent[key]))}` };
    }
    const list = sent[`${key}s`];
    if (Array.isArray(list) && list.length > 0 && list.every(isSaid)) {
      const shown = list.slice(0, 3).map((value) => write(String(value)));
      const rest = list.length - shown.length;
      const many = list.length > 1;
      return {
        known,
        many,
        name: `${known.noun}${many ? "s" : ""} ${shown.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`,
      };
    }
  }
  return null;
};

export interface SaveName {
  /** "Order 300580", "Note on order 300580", "Contact (Customer ZZ1)". */
  readonly what: string;
  readonly many: boolean;
  /** "cancelled" */
  readonly done: string;
}

/** What the save `tag` of `sent` is called; `page` is what the page it was made on is called. */
export const saveName = (tag: string, sent: unknown, page: string): SaveName => {
  const payload = (typeof sent === "object" && sent !== null ? sent : {}) as Record<
    string,
    unknown
  >;
  const words = tag
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(" ");
  const verb = words[0] ?? "save";
  const said = SAID[tag];
  // "mark invoices posted": the invoices were not marked posted.
  const state = verb === "mark" && said === undefined ? words.at(-1) : undefined;
  const object = words.slice(1, state === undefined ? undefined : -1).join(" ");
  const done = said?.[1] ?? (state === undefined ? doneWord(verb) : `marked ${state}`);
  // People know a quote by its reference, which its page is called by, not by the number sent.
  const onQuote = /^quote\b/.test(object) && page.startsWith("Quote ") && !MAKES.has(verb);
  const found = onQuote
    ? { known: QUOTE, many: false, name: page.replace("Q", "q") }
    : recordIn(payload);

  const itself = said?.[0] ?? plainNoun(object);
  const singular = itself.toLowerCase().replace(/([^su])s$/, "$1");
  const noun = found?.known.noun.toLowerCase() ?? "";
  if (found !== null && (singular === noun || singular.endsWith(` ${noun}`))) {
    // "supplier request 12": of the several kinds of request, this one.
    const kind = singular.slice(0, singular.length - noun.length);
    return { what: capital(kind + found.name), many: found.many, done };
  }
  // A customer's or a machine's own code is sent as just "code".
  if (isSaid(payload.code) && itself !== "") {
    return { what: capital(`${itself} ${payload.code}`), many: isMany(itself), done };
  }
  if (found !== null) {
    const starts = found.known.starts;
    const part = said?.[0] ?? plainNoun(starts ? object.replace(starts, "") : object);
    const joins = said?.[2] ?? found.known.joins ?? "on";
    return { what: `${capital(part)} ${joins} ${found.name}`, many: isMany(part), done };
  }
  // On the record's own page the page's name has its number: "Stocktake 12".
  const own = !MAKES.has(verb) && page.toLowerCase().startsWith(`${singular} `);
  const what = own ? page : `${capital(itself)}${page === "" ? "" : ` (${page})`}`;
  return { what, many: !own && isMany(itself), done };
};

/** "Order 300580 was not cancelled"; when no answer came, "may not have been". */
export const notSaved = ({ what, many, done }: SaveName, sure: boolean): string =>
  `${what} ${sure ? (many ? "were not" : "was not") : "may not have been"} ${done}`;
