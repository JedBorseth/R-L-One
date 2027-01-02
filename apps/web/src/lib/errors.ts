import type { RlOneRpcs } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { PERMISSIONS, type Permission } from "@rl-one/domain/permissions";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import type { Rpc, RpcGroup } from "effect/rpc";
import * as SchemaIssue from "effect/SchemaIssue";
import { formatNumber, label } from "@/lib/format";
import { BOX_UNREAD, type BoxUnread } from "@/lib/pressed-button";
import { whoCan } from "@/lib/who-can";

const isPermission = (p: string): p is Permission => PERMISSIONS.some((known) => known === p);

const entityNames: Record<string, string> = {
  WorksOrder: "job",
  JobOperation: "job step",
  SalesOrder: "order",
  SalesOrderLine: "order line",
  Despatch: "BOL",
  "Draft despatch": "draft BOL",
  CrmTask: "CRM task",
  Spec: "item",
  SpecVersion: "item version",
  SpecSample: "sample",
  SpecDocument: "item document",
  SpecRoute: "item route",
  SpecComponent: "component",
  ProductionBooking: "booking",
  ProductionTimer: "timer",
  ReferenceCode: "code",
  NumberSequence: "document number series",
  Material: "board grade",
};

/** A record type the server names in an error ("WorksOrder"), as staff call it ("job"). */
export function entityName(entity: unknown): string {
  const raw = String(entity ?? "record");
  return (
    entityNames[raw] ??
    raw
      .replace(/_/g, " ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
  );
}

/** `entityName` at the start of a sentence. */
export const EntityName = (entity: unknown): string => {
  const name = entityName(entity);
  return name.charAt(0).toUpperCase() + name.slice(1);
};

const fieldNames: Record<string, string> = {
  reasonCode: "reason code",
  locationCode: "location",
  palletTypeCode: "pallet type",
  taxCode: "tax code",
  priceUnitCode: "price unit",
  currencyCode: "currency",
  buyerCode: "buyer",
  deliveryCode: "delivery code",
  // Boxes whose label isn't the contract's name in plain letters.
  boardLeadDays: "board lead time",
  boardMinMsf: "board minimum",
  boardSmallOrderPremium: "small-order premium",
  boardWastePct: "board waste",
  bundleQty: "quantity per bundle",
  burstLbs: "Mullen burst",
  carrierName: "usual carrier",
  creditRef: "credit reference",
  damagedQty: "damaged quantity",
  despatchNo: "BOL number",
  doubleWallQty: "double wall pallet quantity",
  flatPct: "percentage of flat",
  freightBillTo: "account to bill freight to",
  fuelPct: "fuel",
  haulier: "carrier",
  inkCountDays: "days between ink counts",
  lbPerMsf: "basis weight",
  lbsPerMsf: "weight",
  maxChop: "longest cut length",
  maxKnives: "most knives",
  maxOrderQty: "largest order quantity",
  maxReverseTools: "most reverse tools",
  maxStock: "maximum stock",
  maxTools: "most tools",
  minChop: "shortest cut length",
  minJobValue: "minimum job value",
  minOrderQty: "minimum order quantity",
  minStock: "minimum stock",
  nextValue: "next number",
  noteNo: "delivery note number",
  numberOutChop: "number out along",
  numberOutChop2: "number out along of component 2",
  numberOutDeckle: "number out across",
  numberOutDeckle2: "number out across of component 2",
  oldInvoiceNo: "old invoice number",
  operators: "crew",
  oversPct: "overs",
  palletCount: "pallets",
  palletHeightIn: "pallet height",
  palletLengthIn: "pallet length",
  palletQty: "quantity per pallet",
  palletWidthIn: "pallet width",
  reloadMinutes: "minutes to reload",
  reorderLevel: "re-order level",
  rollWidthIn: "roll width",
  sentReference: "tracking number",
  sentTo: "ship to",
  sentVia: "sent by",
  singleWallQty: "single wall pallet quantity",
  specNo: "item",
  stackFactorPct: "pallet stack factor",
  stopMinutes: "minutes at each stop",
  takeUp: "take-up",
  unitCost: "cost per unit",
  versionNo: "version",
};

/** "lines[2].taxCode" → "Line 3: “X” is not a known tax code."; plain fields by their name. */
const unknownReference = (field: string, value: string) => {
  const line = /^lines\[(\d+)\]\.(\w+)$/.exec(field);
  if (line) {
    const name = fieldNames[line[2] ?? ""] ?? line[2];
    return `Line ${Number(line[1]) + 1}: “${value}” is not a known ${name}. Pick one from the list.`;
  }
  return `“${value}” is not a known ${fieldNames[field] ?? field}. Pick one from the list.`;
};

/** A sentence from the server, ending in a full stop. */
const sentence = (message: string) => (/[.!?]$/.test(message) ? message : `${message}.`);

/**
 * Every tagged error an RPC in the contract can fail with, including the sign-in middleware's
 * `Unauthorized` and `Forbidden`. A new tagged error in `packages/domain` joins this union, and
 * `messages` below stops compiling until it has a sentence.
 */
export type ContractError = Rpc.Error<RpcGroup.Rpcs<typeof RlOneRpcs>>;
export type ContractErrorTag = ContractError["_tag"];

type MessageFor<K extends string> = (error: Extract<ContractError, { readonly _tag: K }>) => string;

const SOMETHING_WRONG = "Something went wrong. Try again, and tell IT if it keeps happening.";
const OFFLINE = "Couldn't reach the server. Check your connection and try again.";

const messages: { readonly [K in ContractErrorTag]: MessageFor<K> } = {
  NotFound: (e) => `${EntityName(e.entity)} ${e.key} was not found. It may have been deleted.`,
  CustomerNotFound: (e) => `Customer ${e.code} was not found. It may have been deleted.`,
  CustomerCodeTaken: (e) => `Customer code ${e.code} is already taken. Pick another code.`,
  AlreadyExists: (e) => `${EntityName(e.entity)} ${e.key} already exists.`,
  ItemPrefixTaken: (e) =>
    `${e.itemPrefix} is already on ${e.customerCode}'s item numbers. Pick other letters.`,
  UnknownReference: (e) => unknownReference(e.field, e.value),
  InvalidState: (e) => sentence(e.message),
  ValidationFailed: (e) => sentence(e.message),
  OrderLineRefused: (e) => `Line ${e.line}: ${sentence(e.message)}`,
  BackToBackLineRefused: (e) => `Line ${e.line}: ${sentence(e.message)}`,
  BelowMinimumOrderValue: () =>
    "The line is below the minimum order value. Accept that to enter it anyway.",
  StocktakeOverlap: (e) =>
    `Some of this stock is already being counted on ${e.open.map((o) => `stocktake ${o.id}`).join(", ")}. Finish or cancel that count first.`,
  AlreadyCounted: (e) =>
    `${e.palletId === null ? e.partNo : `Pallet P${e.palletId} (${e.partNo})`} is already counted at ${e.locationCode}: ${formatNumber(e.earlier.reduce((sum, c) => sum + c.quantity, 0))}. Replace that count or add to it.`,
  PalletElsewhere: (e) =>
    `Pallet P${e.palletId} (${e.partNo}) is at ${e.locationCode} on the books, not at ${e.at}. Say whether it has moved here before counting it.`,
  PalletsMoved: (e) =>
    e.pallets
      .map((p) => `Pallet #${p.palletId} has moved: it is now at ${p.locationCode}.`)
      .join(" "),
  BoardOnOrder: (e) => `${sentence(e.message.charAt(0).toUpperCase() + e.message.slice(1))}`,
  JobRouteChanged: (e) =>
    `Someone else changed the steps of job ${e.woNo}. Check the route as it is now, then move the step again.`,
  InsufficientStock: (e) =>
    `Not enough stock of ${e.partNo}: ${formatNumber(e.requested)} asked for, ${formatNumber(e.available)} available.`,
  OverShipment: (e) =>
    e.overUnderPct === 0
      ? `Line ${e.orderNo}/${e.lineNo} can ship at most ${formatNumber(e.allowed)} more: the customer takes exactly the quantity ordered. ${formatNumber(e.requested)} is too many.`
      : `Line ${e.orderNo}/${e.lineNo} can ship at most ${formatNumber(e.allowed)} more: the order quantity plus the ${formatNumber(e.overUnderPct)}% over/under allowance. ${formatNumber(e.requested)} is too many.`,
  OverInvoiced: (e) =>
    `Order line ${e.orderNo}/${e.lineNo} has ${formatNumber(e.left)} left to invoice (ordered, less shipped and already invoiced). ${formatNumber(e.requested)} is too many.`,
  OverReceiptRefused: (e) =>
    `Line ${e.lineNo} can take at most ${formatNumber(Math.max(0, e.maxQuantity - e.alreadyReceived))} more: the ${formatNumber(e.ordered)} ordered plus the supplier's ${formatNumber(e.tolerancePct)}% tolerance. Receive less, or change the order first.`,
  NotLatestSpecVersion: (e) =>
    `${e.partNo} is not the latest version of the item: ${itemNumber(e.specNo, e.latestVersionNo)} is. Use the latest version.`,
  ProspectChecksMissing: (e) =>
    `Not recorded yet: ${e.missing.map((check) => label(check).toLowerCase()).join(" and ")}. Record them, or convert anyway.`,
  NeedsConfirming: (e) => `Not saved. ${sentence(e.question)} Check the number, then save again.`,
  StatusLinkInvalid: () =>
    "This link has expired or been turned off. Ask RL Packaging for a new one.",
  Unauthorized: () => "Your session has ended. Sign in again.",
  Forbidden: (e) =>
    isPermission(e.permission)
      ? `Your roles don't allow this. It needs ${whoCan(e.permission)}.`
      : "Your roles don't allow this. Ask an admin if you need it.",
};

/**
 * Per-screen wording that replaces the default sentence for some errors. `RpcClientError` is a
 * call that never reached the server; `unknown` anything else (a defect, a decode bug).
 */
export type ErrorOverrides = {
  readonly [K in ContractErrorTag]?: MessageFor<K>;
} & {
  readonly RpcClientError?: () => string;
  readonly unknown?: () => string;
};

const isTagged = (error: unknown): error is { readonly _tag: string } =>
  typeof error === "object" &&
  error !== null &&
  "_tag" in error &&
  typeof (error as { _tag: unknown })._tag === "string";

/** A field's name in the contract, as the box is called: "length16ths" → "length". */
const boxName = (field: string) =>
  fieldNames[field] ??
  entityName(field.replace(/(?:16ths|Pct|Code|Qty|Cents)$/, (end) => unitEndings[end] ?? ""));
const unitEndings: Record<string, string> = { Pct: " percentage", Code: "", Qty: " quantity" };

/** What only a programmer would follow: a pattern, a type's name, an encoding. */
const TECHNICAL = /RegExp|string|object|array|entr(?:y|ies)|size of|decoded|undefined|null|"|\|/i;

/**
 * The library's "a value less than or equal to 9999" → "It can be at most 9,999."; the
 * contract's own words ("10,000,000 or less") → "It takes 10,000,000 or less." Null for what
 * only a programmer would follow.
 */
const whatItTakes = (expected: string, field: string): string | null => {
  // Sizes are kept in sixteenths of an inch, and typed in inches.
  const inches = field.endsWith("16ths");
  const shown = (n: string) => {
    const value = Number(n.replaceAll(",", ""));
    return inches ? `${formatNumber(value / 16)}"` : formatNumber(value);
  };
  const number = "(-?[\\d.,]+(?:e[+-]?\\d+)?)";
  const is = (pattern: string) => new RegExp(`^(?:${pattern})$`).exec(expected);
  const most = is(`a value less than or equal to ${number}`) ?? is(`${number} or less`);
  if (most) return `It can be at most ${shown(most[1]!)}.`;
  const under = is(`a value less than ${number}`);
  if (under) return `It must be under ${shown(under[1]!)}.`;
  const least = is(`a value greater than or equal to ${number}`);
  if (least) return `It can't be less than ${shown(least[1]!)}.`;
  const over = is(`a value greater than ${number}`);
  if (over) return `It must be more than ${shown(over[1]!)}.`;
  const between =
    is(`a value between ${number} and ${number}`) ?? is(`a number from ${number} to ${number}`);
  if (between) return `It must be between ${shown(between[1]!)} and ${shown(between[2]!)}.`;
  const short = is("a value with a length of at most (\\d+)");
  if (short) return `It can be at most ${formatNumber(Number(short[1]))} characters long.`;
  if (is("a value with a length of at least 1")) return "It can't be empty.";
  if (is("an integer|a 32-bit integer")) return "It must be a whole number.";
  if (is("a finite number|number")) return "It must be a number.";
  return TECHNICAL.test(expected) ? null : `It takes ${expected}.`;
};

/**
 * What was typed doesn't fit the contract, so the call never left the browser: which box, and
 * what it takes. "Expected … at ["lines"][0]["quantity"]" → "Line 1: check the quantity. It can
 * be at most 999,999,999,999."
 */
const describeRefusedInput = (message: string): string | null => {
  const [expected = "", at = ""] = message.split("\n");
  const path = [...at.matchAll(/\["([^"]+)"\]|\[(\d+)\]/g)];
  const field = path.findLast((part) => part[1] !== undefined)?.[1];
  if (!field || !expected.startsWith("Expected ")) return null;
  const line = path.find((part) => part[2] !== undefined)?.[2];
  const takes =
    whatItTakes(expected.slice("Expected ".length).replace(/, got .*$/, ""), field) ??
    "RL One can't read what is there.";
  // A quote's typed prices go by their quantity: the price is what is wrong, not the 1,000.
  const name =
    path[0]?.[1] === "priceOverrides" && field !== "priceOverrides"
      ? `price each for ${formatNumber(Number(field))}`
      : boxName(field);
  const check = `heck the ${name}. ${takes}`;
  return line === undefined ? `C${check}` : `Line ${Number(line) + 1}: c${check}`;
};

const formatIssue = SchemaIssue.makeFormatterDefault();

/** What a refused payload says, from its `SchemaError` or the issue under the error it threw. */
const refusedInput = (error: Error): string | null => {
  if (SchemaIssue.isIssue(error.cause)) return formatIssue(error.cause);
  return isTagged(error) && error._tag === "SchemaError" ? error.message : null;
};

/** `fetch` rejects with a TypeError when the browser is offline or the server is unreachable. */
const isNetworkFailure = (error: unknown) =>
  error instanceof TypeError && /fetch|network|load failed/i.test(error.message);

/**
 * A sentence for a failed RPC: any tagged error of the contract (`packages/domain`), the
 * sign-in middleware's `Unauthorized` and `Forbidden`, and transport failures. Pass
 * `overrides` for wording that only makes sense on one screen.
 */
export function describeError(error: unknown, overrides?: ErrorOverrides): string {
  if (isTagged(error)) {
    if (error._tag === BOX_UNREAD) return (error as BoxUnread).message;
    if (error._tag === "RpcClientError") return overrides?.RpcClientError?.() ?? OFFLINE;
    if (Object.hasOwn(messages, error._tag)) {
      const tag = error._tag as ContractErrorTag;
      const message = (overrides?.[tag] ?? messages[tag]) as (e: unknown) => string;
      return message(error);
    }
  }
  const refused = error instanceof Error ? refusedInput(error) : null;
  const check = refused === null ? null : describeRefusedInput(refused);
  if (check !== null) return check;
  if (isNetworkFailure(error)) return overrides?.RpcClientError?.() ?? OFFLINE;
  return overrides?.unknown?.() ?? SOMETHING_WRONG;
}

/**
 * Whether the server answered with one of the contract's own errors, so the connection is fine.
 * An ended session doesn't count: nothing was looked up.
 */
export const wasAnswered = (cause: Cause.Cause<unknown>): boolean => {
  const error = Cause.squash(cause);
  return isTagged(error) && error._tag !== "Unauthorized" && Object.hasOwn(messages, error._tag);
};

/** `describeError` for a failed RPC's cause: its typed failure, else whatever squashed it. */
export const describeCause = (cause: Cause.Cause<unknown>, overrides?: ErrorOverrides): string =>
  describeError(Cause.squash(cause), overrides);

/** Whether cancelling something was refused because it is cancelled already: there is no harm done. */
export const isAlreadyCancelled = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "_tag" in error &&
  error._tag === "InvalidState" &&
  "message" in error &&
  /\bis (?:already )?cancelled\.?$/.test(String(error.message));

/** The message for a failed mutation exit (`useAtomSet(..., { mode: "promiseExit" })`). */
export function describeExit(
  exit: Exit.Exit<unknown, unknown>,
  overrides?: ErrorOverrides,
): string | null {
  if (Exit.isSuccess(exit)) return null;
  return describeCause(exit.cause, overrides);
}
