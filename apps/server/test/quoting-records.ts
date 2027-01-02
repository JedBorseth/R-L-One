import { businessDate, type Permission, type PriceBookBody, type Role } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { addDays } from "../src/production/Calendar.ts";
import { asRoles, type Columns, day, insert, refusedAs, rpc, zz } from "./support.ts";

/**
 * A quote or an item, and what staff do with it. Each call takes the quote or item itself, or its
 * number, then what the call says: `saveQuote(quote, { title: "ZZ tray" })`,
 * `setSpecStatus(spec, "approved")`. An item is made by `newSpec` in records.ts.
 */

type Which = number | { readonly quoteNo: number };
const on = (quote: Which) => ({ quoteNo: typeof quote === "number" ? quote : quote.quoteNo });

type Payload<Call extends (payload: never, ...more: never) => unknown> = Parameters<Call>[0];
type More<
  Call extends (payload: never, ...more: never) => unknown,
  Said extends string = never,
> = Omit<Payload<Call>, "quoteNo" | "specNo" | Said>;

/** A new quote of this kind, for no customer and at its engine's defaults unless `more` says so. */
export const newQuote = (
  quoteType: Payload<typeof rpc.createQuote>["quoteType"],
  more: Omit<Payload<typeof rpc.createQuote>, "quoteType"> = {},
) => rpc.createQuote({ quoteType, ...more });

export const getQuote = (quote: Which) => rpc.getQuote(on(quote));

export const saveQuote = (quote: Which, changes: More<typeof rpc.saveQuote>) =>
  rpc.saveQuote({ ...on(quote), ...changes });

export const sendQuote = (
  quote: Which,
  recipients: ReadonlyArray<string>,
  more: More<typeof rpc.sendQuote, "recipients"> = {},
) => rpc.sendQuote({ ...on(quote), recipients, ...more });

/** Marks it sent, won, lost or a draft again. */
export const markQuote = (
  quote: Which,
  status: Payload<typeof rpc.setQuoteStatus>["status"],
  more: More<typeof rpc.setQuoteStatus, "status"> = {},
) => rpc.setQuoteStatus({ ...on(quote), status, ...more });

/** An approver's answer to a quote submitted to them. */
export const decideQuote = (
  quote: Which,
  decision: Payload<typeof rpc.decideQuote>["decision"],
  more: More<typeof rpc.decideQuote, "decision"> = {},
) => rpc.decideQuote({ ...on(quote), decision, ...more });

export const requoteQuote = (
  quote: Which,
  reason: Payload<typeof rpc.requoteQuote>["reason"],
  more: More<typeof rpc.requoteQuote, "reason">,
) => rpc.requoteQuote({ ...on(quote), reason, ...more });

export const duplicateQuote = (quote: Which, more: More<typeof rpc.duplicateQuote> = {}) =>
  rpc.duplicateQuote({ ...on(quote), ...more });

/** Makes it an item, and an order of it if `more` has one. */
export const convertQuote = (quote: Which, more: More<typeof rpc.convertQuote> = {}) =>
  rpc.convertQuote({ ...on(quote), ...more });

/** What converting it would make, as the dialog shows it. */
export const previewConversion = (quote: Which) => rpc.previewQuoteConversion(on(quote));

type Item = string | { readonly specNo: string };
const of = (spec: Item) => ({ specNo: typeof spec === "string" ? spec : spec.specNo });

export const getSpec = (spec: Item, more: More<typeof rpc.getSpec> = {}) =>
  rpc.getSpec({ ...of(spec), ...more });

export const updateSpec = (spec: Item, changes: More<typeof rpc.updateSpecVersion>) =>
  rpc.updateSpecVersion({ ...of(spec), ...changes });

export const setSpecStatus = (
  spec: Item,
  status: Payload<typeof rpc.setSpecStatus>["status"],
  more: More<typeof rpc.setSpecStatus, "status"> = {},
) => rpc.setSpecStatus({ ...of(spec), status, ...more });

export const setBreaks = (
  spec: Item,
  breaks: Payload<typeof rpc.setSpecQtyBreaks>["breaks"],
  more: More<typeof rpc.setSpecQtyBreaks, "breaks"> = {},
) => rpc.setSpecQtyBreaks({ ...of(spec), breaks, ...more });

export const setCharges = (
  spec: Item,
  charges: Payload<typeof rpc.setSpecCharges>["charges"],
  more: More<typeof rpc.setSpecCharges, "charges"> = {},
) => rpc.setSpecCharges({ ...of(spec), charges, ...more });

export const setRoute = (
  spec: Item,
  route: Payload<typeof rpc.setSpecRoute>["route"],
  more: More<typeof rpc.setSpecRoute, "route"> = {},
) => rpc.setSpecRoute({ ...of(spec), route, ...more });

/** Raises its next version, for this reason. */
export const raiseVersion = (
  spec: Item,
  versionReason: string,
  more: More<typeof rpc.raiseSpecVersion, "versionReason"> = {},
) => rpc.raiseSpecVersion({ ...of(spec), versionReason, ...more });

export const cloneSpec = (spec: Item, more: More<typeof rpc.cloneSpec> = {}) =>
  rpc.cloneSpec({ ...of(spec), ...more });

export const archiveSpec = (spec: Item, archived = true) =>
  rpc.archiveSpec({ ...of(spec), archived });

export const specEvents = (spec: Item) => rpc.listSpecEvents(of(spec));

type Increase = Payload<typeof rpc.savePriceIncrease>;
type Raised = NonNullable<Increase["customers"]>[number];

/** A draft to raise customers' prices by `defaultPct`, or one of them by a % of its own, from 2020 on. */
export const customerIncrease = (
  customers: ReadonlyArray<string | Raised>,
  defaultPct: number,
  more: Partial<Increase> = {},
) =>
  rpc.savePriceIncrease({
    kind: "customer",
    name: "ZZ general",
    effectiveDate: day("2020-01-01"),
    defaultPct,
    customers: customers.map((customer) =>
      typeof customer === "string"
        ? { customerCode: customer, pct: defaultPct, reason: "" }
        : customer,
    ),
    ...more,
  });

/** A draft of a mill's increase of a price book by `defaultPct`, from November 2026. */
export const millIncrease = (bookCode: string, defaultPct: number, more: Partial<Increase> = {}) =>
  rpc.savePriceIncrease({
    kind: "supplier",
    name: "ZZ mill",
    effectiveDate: day("2026-11-01"),
    defaultPct,
    bookCode,
    ...more,
  });

type Saved = { readonly id: number };
export const applyIncrease = ({ id }: Saved) => rpc.applyPriceIncrease({ id });
export const undoIncrease = ({ id }: Saved) => rpc.undoPriceIncrease({ id });
export const deleteIncrease = ({ id }: Saved) => rpc.deletePriceIncrease({ id });
export const increaseImpact = ({ id }: Saved) => rpc.priceIncreaseImpact({ id });

/** Somebody with only this role is refused, for want of this permission. */
export const forbidden =
  (role: Role, permission: Permission) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(asRoles([role]), refusedAs("Forbidden", { permission }));

/** `days` from today, business time. */
export const inDays = (days: number) => addDays(businessDate(), days);

/** Sets who must approve quotes, nobody unless `rules` says otherwise, and any `other` settings. */
export const approvalRules = (rules: object = {}, other: object = {}) => {
  const off = { required: "off", approvers: [], autoApproveUnder: 0, minMarginPct: 0 };
  return rpc.updateQuotingSettings({ settings: { approval: { ...off, ...rules }, ...other } });
};

/**
 * What a made-up price book says: one single-wall C flute kraft grade, at a price per MSF for each of
 * its tiers, the first from 0 MSF, the next from 10 and so on.
 */
export const bookOf = (
  gradeKey: string,
  prices: ReadonlyArray<number>,
  more: Partial<PriceBookBody> = {},
): PriceBookBody => ({
  notes: "ZZ test list",
  tiers: prices.map((_, i) => ({ key: `t${i + 1}`, label: `${10 * i}+ MSF`, minMsf: 10 * i })),
  grades: [
    {
      id: "g1",
      key: gradeKey,
      label: `ZZ ${gradeKey}`,
      wall: "SW",
      flutes: ["C"],
      liner: "kraft",
      top: "35",
      mediums: 1,
      prices,
    },
  ],
  adders: [],
  surcharges: [],
  sizeAdders: [],
  setup: [],
  ...more,
});

/** Puts a price book straight on file, whatever its `body` says; gives its code. */
export const addBook = (
  body: object,
  { code = zz("PB"), ...more }: Columns & { code?: string } = {},
) =>
  insert("board_price_books", {
    code,
    name: `ZZ Board ${code}`,
    body: JSON.stringify(body),
    ...more,
  }).pipe(Effect.as(code));
