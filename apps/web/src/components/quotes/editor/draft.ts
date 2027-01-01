import type {
  IsoDate,
  ItemOrdering,
  Quote,
  QuoteCopy,
  QuoteCopyPatch,
  QuoteNoteBlock,
  QuoteTooling,
  SaveQuoteInput,
} from "@rl-one/domain";
import {
  type BaseInputs,
  chargedTooling,
  type PriceOverrides,
  type QuoteRates,
  type QuotingContext,
  quoteEngine,
  ratesOfQuote,
  runQuote,
  withBracketPrices,
  withQuoteRates,
} from "@rl-one/domain/quoting";
import type { QuoteHeaderValue } from "../quote-header";
import { hiddenQuantitiesOf, unsentKeys } from "./breaks";

/**
 * The editor's local copy of a quote: what the estimator is changing, compared against the
 * saved quote to know what is unsaved and to send only what changed.
 */
export interface QuoteDraft {
  readonly header: QuoteHeaderValue;
  readonly inputs: BaseInputs;
  readonly priceOverrides: Readonly<Record<string, number>>;
  /**
   * The exchange rates the quote is priced with: its own, saved with it, or Setup's for a
   * quote saved before quotes kept them.
   */
  readonly rates: QuoteRates;
  readonly notesDoc: ReadonlyArray<QuoteNoteBlock>;
  readonly customerNotes: string;
  readonly internalNotes: string;
  /** New die or plates to make; saved like the internal notes, on any status. */
  readonly tooling: QuoteTooling;
  /** Terms for this quote alone; null follows Setup's. */
  readonly ownTerms: string | null;
  /** How the item is ordered: its minimum, how often, its lead time. */
  readonly ordering: ItemOrdering;
  /** What the customer's copy carries besides the prices. */
  readonly copy: QuoteCopyValue;
  /**
   * The breaks not sent to the customer, by column key (`editor/breaks.ts`): what the Send
   * ticks edit. `copy.hiddenQuantities`, which is saved, follows it.
   */
  readonly unsent: ReadonlyArray<string>;
}

/** The customer's copy fields as the editor holds them. */
export type QuoteCopyValue = { readonly [K in keyof QuoteCopy]: QuoteCopy[K] };

/** Normalizes stored inputs without running the full pricing calculation. */
const normalizeInputs = (
  quoteType: Quote["quoteType"],
  raw: unknown,
  ctx: QuotingContext,
): BaseInputs => {
  const engine = quoteEngine(quoteType);
  try {
    return engine.normalize(raw, ctx);
  } catch {
    return engine.defaults(ctx);
  }
};

/**
 * The draft of a saved quote, its inputs read by the engine's `normalize`. `ctx` is Setup's
 * context: the draft carries the quote's own rates.
 */
export const draftOf = (q: Quote, ctx: QuotingContext): QuoteDraft => {
  const rates = ratesOfQuote(q, ctx.settings);
  return {
    unsent:
      q.copy.hiddenQuantities.length === 0
        ? []
        : unsentKeys(
            q.copy.hiddenQuantities,
            q.breaks.map((b) => b.quantity),
            runQuote(q.quoteType, q.inputs, withQuoteRates(ctx, rates)).result.columns,
          ),
    header: {
      customerCode: q.customerCode,
      contactId: q.contactId,
      title: q.title,
      quoteDate: q.quoteDate,
      validDays: q.validDays,
    },
    inputs: normalizeInputs(q.quoteType, q.inputs, ctx),
    priceOverrides: q.priceOverrides,
    rates,
    notesDoc: q.notesDoc,
    customerNotes: q.customerNotes,
    internalNotes: q.internalNotes,
    tooling: q.tooling,
    ownTerms: q.ownTerms,
    ordering: q.ordering,
    copy: { ...q.copy },
  };
};

/** JSON with object keys sorted, so two equal values compare equal whatever their key order. */
export const stableJson = (v: unknown): string =>
  JSON.stringify(v, (_key, x: unknown) =>
    x !== null && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : x,
  );

type Changes = { -readonly [K in Exclude<keyof SaveQuoteInput, "quoteNo">]?: SaveQuoteInput[K] };

/** The `saveQuote` fields that differ between the draft and the saved quote's draft. */
export const changesOf = (d: QuoteDraft, saved: QuoteDraft): Changes => {
  const out: Changes = {};
  const h = d.header;
  const s = saved.header;
  if (h.customerCode !== s.customerCode) out.customerCode = h.customerCode;
  if (h.contactId !== s.contactId) out.contactId = h.contactId;
  if (h.title !== s.title) out.title = h.title;
  if (h.quoteDate !== s.quoteDate) out.quoteDate = h.quoteDate as IsoDate;
  if (h.validDays !== s.validDays) out.validDays = h.validDays;
  if (d.inputs !== saved.inputs && stableJson(d.inputs) !== stableJson(saved.inputs)) {
    out.inputs = d.inputs;
  }
  if (
    d.priceOverrides !== saved.priceOverrides &&
    stableJson(d.priceOverrides) !== stableJson(saved.priceOverrides)
  ) {
    out.priceOverrides = d.priceOverrides;
  }
  if (d.rates.fxUSDCAD !== saved.rates.fxUSDCAD) out.fxUSDCAD = d.rates.fxUSDCAD;
  if (d.rates.usdSell !== saved.rates.usdSell) out.usdSell = d.rates.usdSell;
  if (d.notesDoc !== saved.notesDoc && stableJson(d.notesDoc) !== stableJson(saved.notesDoc)) {
    out.notesDoc = d.notesDoc;
  }
  if (d.customerNotes !== saved.customerNotes) out.customerNotes = d.customerNotes;
  if (d.internalNotes !== saved.internalNotes) out.internalNotes = d.internalNotes;
  if (d.tooling !== saved.tooling && stableJson(d.tooling) !== stableJson(saved.tooling)) {
    out.tooling = d.tooling;
  }
  if (d.ownTerms !== saved.ownTerms) out.ownTerms = d.ownTerms;
  if (d.ordering !== saved.ordering && stableJson(d.ordering) !== stableJson(saved.ordering)) {
    out.ordering = d.ordering;
  }
  // A change of customer blanks these on the server unless the save says what they are now.
  const newCustomer = out.customerCode !== undefined && s.customerCode !== null;
  if (newCustomer) out.ownTerms = d.ownTerms;
  if (d.copy !== saved.copy || newCustomer) {
    const patch: Record<string, unknown> = newCustomer
      ? { yourRef: d.copy.yourRef, attention: d.copy.attention }
      : {};
    for (const key of Object.keys(d.copy) as Array<keyof QuoteCopyValue>) {
      if (stableJson(d.copy[key]) !== stableJson(saved.copy[key])) patch[key] = d.copy[key];
    }
    if (Object.keys(patch).length > 0) out.copy = patch as QuoteCopyPatch;
  }
  return out;
};

/**
 * `d` given to another customer: the old customer's contact, reference, buyer, delivery address
 * and terms come off it. Giving it back to the customer it is saved with brings back theirs.
 */
export const withCustomer = (
  d: QuoteDraft,
  saved: QuoteDraft,
  header: Partial<QuoteDraft["header"]>,
): QuoteDraft => {
  const next = { ...d, header: { ...d.header, ...header } };
  if (next.header.customerCode === d.header.customerCode) return next;
  if (next.header.customerCode === saved.header.customerCode) {
    const { yourRef, attention, shipToAddressId } = saved.copy;
    return {
      ...next,
      header: { ...next.header, contactId: saved.header.contactId },
      copy: { ...d.copy, yourRef, attention, shipToAddressId },
      ownTerms: saved.ownTerms,
    };
  }
  if (d.header.customerCode === null) return next;
  return {
    ...next,
    copy: { ...d.copy, yourRef: "", attention: "", shipToAddressId: null },
    ownTerms: null,
  };
};

/** Whether the changes touch what an approval covers (inputs, prices and exchange rates). */
export const changesPricing = (c: Changes) =>
  c.inputs !== undefined ||
  c.priceOverrides !== undefined ||
  c.fxUSDCAD !== undefined ||
  c.usdSell !== undefined;

/**
 * `next` with "New die needed" and "New print plate needed" following what the quote charges
 * for: ticked when a die or plates are first priced (or quoted to be confirmed), unticked when
 * the charge goes. A tick changed by hand stays until its charge comes or goes.
 */
export const withToolingTicks = (
  d: QuoteDraft,
  next: QuoteDraft,
  quoteType: Quote["quoteType"],
  ctx: QuotingContext,
): QuoteDraft => {
  const chargedFor = (inputs: BaseInputs) => {
    const run = runQuote(quoteType, inputs, ctx);
    return chargedTooling(quoteType, run.inputs, run.result.oneTime);
  };
  const was = chargedFor(d.inputs);
  const is = chargedFor(next.inputs);
  if (was.die === is.die && was.plates === is.plates) return next;
  return {
    ...next,
    tooling: {
      ...next.tooling,
      ...(was.die === is.die ? {} : { newDie: is.die }),
      ...(was.plates === is.plates
        ? {}
        : { newPlates: is.plates, ...(is.plates ? {} : { plateColours: [] }) }),
    },
  };
};

/**
 * `d` with its inputs, its Send ticks or typed prices changed, and the quantities the customer's
 * copy leaves off worked out again: a sq ft bracket's quantity moves with the size of the box, and
 * a price typed for the bracket goes with it.
 */
export const withBreaks = (
  d: QuoteDraft,
  quoteType: Quote["quoteType"],
  ctx: QuotingContext,
  next: {
    readonly inputs?: BaseInputs;
    readonly unsent?: ReadonlyArray<string>;
    readonly overrides?: PriceOverrides;
  },
): QuoteDraft => {
  const inputs = next.inputs ?? d.inputs;
  const unsent = next.unsent ?? d.unsent;
  const typed = next.overrides ?? d.priceOverrides;
  const bracketed =
    inputs !== d.inputs &&
    inputs.columns?.mode === "sqft" &&
    d.inputs.columns?.mode === "sqft" &&
    Object.keys(typed).length > 0;
  const hides = unsent.length > 0 || d.copy.hiddenQuantities.length > 0;
  if (!hides && !bracketed) return { ...d, inputs, unsent, priceOverrides: typed };
  const { columns } = runQuote(quoteType, inputs, ctx).result;
  const priceOverrides = bracketed
    ? withBracketPrices(typed, runQuote(quoteType, d.inputs, ctx).result.columns, columns)
    : typed;
  if (!hides) return { ...d, inputs, unsent, priceOverrides };
  return {
    ...d,
    inputs,
    unsent,
    priceOverrides,
    copy: { ...d.copy, hiddenQuantities: hiddenQuantitiesOf(columns, unsent) },
  };
};

/** The parts of a draft that set its prices: saving one of them prices the quote again. */
export const repricedBy = (changes: Changes): boolean =>
  changes.inputs !== undefined ||
  changes.priceOverrides !== undefined ||
  changes.fxUSDCAD !== undefined ||
  changes.usdSell !== undefined ||
  changes.quoteDate !== undefined ||
  changes.customerCode !== undefined;

const NAMES: Readonly<Record<string, string>> = {
  L: "length",
  W: "width",
  D: "depth",
  columns: "quantities",
  contactId: "contact",
  customerCode: "customer",
  fxUSDCAD: "US$ buying rate",
  gpByCol: "margins",
  gpPct: "margin",
  notesDoc: "requirements",
  ordering: "ordering",
  ownTerms: "terms",
  priceOverrides: "typed prices",
  quoteDate: "quote date",
  tooling: "tooling",
  unsent: "quantities sent",
  usdSell: "US$ selling rate",
  validDays: "days it is good for",
};

/** What two people changed, by their paths in the draft (`mergeDeep`), as staff call it. */
export const changedNames = (paths: ReadonlyArray<ReadonlyArray<string>>): string => {
  const names = new Set(
    paths.map((path) => {
      const known = path.find((key) => NAMES[key] !== undefined);
      if (known !== undefined) return NAMES[known]!;
      if (path[0] === "copy") return "customer's copy";
      return (path.at(-1) ?? "quote")
        .replace(/(In|Pct|16ths)$/, "")
        .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
        .toLowerCase();
    }),
  );
  const list = [...names];
  const shown = list.length > 5 ? [...list.slice(0, 4), "more"] : list;
  return shown.length === 1 ? shown[0]! : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
};
