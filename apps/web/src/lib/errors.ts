import type { RlOneRpcs } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { PERMISSIONS, type Permission } from "@rl-one/domain/permissions";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import type { Rpc, RpcGroup } from "effect/rpc";
import * as SchemaIssue from "effect/SchemaIssue";
import { formatNumber, label } from "@/lib/format";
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
  SpecSample: "sample",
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

/**
 * What was typed doesn't fit the contract, so the call never left the browser: which box, and
 * what it takes. "Expected … at ["lines"][0]["quantity"]" → "Line 1: check the quantity. It
 * takes a value less than or equal to 999999999999."
 */
const describeRefusedInput = (message: string): string | null => {
  const [expected = "", at = ""] = message.split("\n");
  const path = [...at.matchAll(/\["([^"]+)"\]|\[(\d+)\]/g)];
  const field = path.findLast((part) => part[1] !== undefined)?.[1];
  if (!field || !expected.startsWith("Expected ")) return null;
  const line = path.find((part) => part[2] !== undefined)?.[2];
  const name = fieldNames[field] ?? entityName(field);
  const check = `heck the ${name}. It takes ${expected.slice("Expected ".length)}.`;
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

/** `describeError` for a failed RPC's cause: its typed failure, else whatever squashed it. */
export const describeCause = (cause: Cause.Cause<unknown>, overrides?: ErrorOverrides): string =>
  describeError(Cause.squash(cause), overrides);

/** The message for a failed mutation exit (`useAtomSet(..., { mode: "promiseExit" })`). */
export function describeExit(
  exit: Exit.Exit<unknown, unknown>,
  overrides?: ErrorOverrides,
): string | null {
  if (Exit.isSuccess(exit)) return null;
  return describeCause(exit.cause, overrides);
}
