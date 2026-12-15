import type {
  IsoDate,
  Quote,
  QuoteCopy,
  QuoteCopyPatch,
  QuoteNoteBlock,
  SaveQuoteInput,
} from "@rl-one/domain";
import { type BaseInputs, type QuotingContext, quoteEngine } from "@rl-one/domain/quoting";
import type { QuoteHeaderValue } from "../quote-header";

/**
 * The editor's local copy of a quote: what the estimator is changing, compared against the
 * saved quote to know what is unsaved and to send only what changed.
 */
export interface QuoteDraft {
  readonly header: QuoteHeaderValue;
  readonly inputs: BaseInputs;
  readonly priceOverrides: Readonly<Record<string, number>>;
  readonly notesDoc: ReadonlyArray<QuoteNoteBlock>;
  readonly customerNotes: string;
  readonly internalNotes: string;
  /** What the customer's copy carries besides the prices. */
  readonly copy: QuoteCopyValue;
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

/** The draft of a saved quote, its inputs read by the engine's `normalize`. */
export const draftOf = (q: Quote, ctx: QuotingContext): QuoteDraft => ({
  header: {
    customerCode: q.customerCode,
    contactId: q.contactId,
    title: q.title,
    quoteDate: q.quoteDate,
    validDays: q.validDays,
  },
  inputs: normalizeInputs(q.quoteType, q.inputs, ctx),
  priceOverrides: q.priceOverrides,
  notesDoc: q.notesDoc,
  customerNotes: q.customerNotes,
  internalNotes: q.internalNotes,
  copy: { ...q.copy },
});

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
  if (d.notesDoc !== saved.notesDoc && stableJson(d.notesDoc) !== stableJson(saved.notesDoc)) {
    out.notesDoc = d.notesDoc;
  }
  if (d.customerNotes !== saved.customerNotes) out.customerNotes = d.customerNotes;
  if (d.internalNotes !== saved.internalNotes) out.internalNotes = d.internalNotes;
  if (d.copy !== saved.copy) {
    const patch: Record<string, unknown> = {};
    for (const key of Object.keys(d.copy) as Array<keyof QuoteCopyValue>) {
      if (stableJson(d.copy[key]) !== stableJson(saved.copy[key])) patch[key] = d.copy[key];
    }
    if (Object.keys(patch).length > 0) out.copy = patch as QuoteCopyPatch;
  }
  return out;
};

/** Whether the changes touch what an approval covers (inputs and prices). */
export const changesPricing = (c: Changes) =>
  c.inputs !== undefined || c.priceOverrides !== undefined;
