import {
  ConvertQuoteResult,
  LostReasonCount,
  type PageQuotesInput,
  Quote,
  QuoteBreak,
  QuoteCopy,
  QuoteEmail,
  QuoteEmailed,
  QuoteEvent,
  QuoteListSummary,
  QuotePriceApproval,
  QuoteSend,
  QuoteSet,
  QuoteSummary,
  QuoteTypeChange,
  QuoteTypeChangeBreak,
  QuoteVersion,
  QuotingSetup,
  type StaffUser,
  StockSheet,
  seesQuoteWorkings,
} from "@rl-one/domain";
import { DEFAULT_SETTINGS, quoteFreight, storedOtherPrice } from "@rl-one/domain/quoting";
import { redactAiConversion } from "../shared/AiConversions.ts";
import { seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { redactPriceHistory } from "../specs/priceHistory.ts";

/**
 * What a member of staff may see of quotes and the quoting setup. Repos return everything;
 * the handlers pass their results through these.
 */

interface Sight {
  readonly prices: boolean;
  readonly costs: boolean;
  /** A quote's profit margins: `margins.view`, on prices the user sees. */
  readonly margins: boolean;
}

const sightOf = (user: StaffUser): Sight => {
  const prices = user.can("prices.view");
  const costs = user.can("costs.view");
  return { prices, costs, margins: prices && user.can("margins.view") };
};

const redactBreak = (b: QuoteBreak, sight: Sight): QuoteBreak =>
  new QuoteBreak({
    ...b,
    unitCost: sight.costs ? b.unitCost : null,
    calcUnitPrice: sight.prices ? b.calcUnitPrice : null,
    unitPrice: sight.prices ? b.unitPrice : null,
    total: sight.prices ? b.total : null,
    marginPct: sight.margins ? b.marginPct : null,
    deliveredUnitPrice: sight.prices ? b.deliveredUnitPrice : null,
  });

/** Starts the part of a `type_changed` event's note that names what did not carry across. */
export const TYPE_CHANGE_LOST = ". Not carried across: ";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * The stored CalcResult as `sight` allows: whole with costs; with prices, its one-time charges,
 * how it packs on pallets, its freight and its second price, which the customer's copy prints.
 */
const redactResults = (results: unknown, sight: Sight): unknown => {
  if (sight.costs && sight.prices) return results;
  if (sight.prices && isRecord(results)) {
    const otherPrice = storedOtherPrice(results);
    const freight = quoteFreight(results);
    return {
      oneTime: results.oneTime ?? [],
      ...(results.pallet === undefined ? {} : { pallet: results.pallet }),
      ...(otherPrice === null ? {} : { otherPrice }),
      ...(freight.length === 0 ? {} : { freight }),
      ...(results.piecesPerPallet === undefined
        ? {}
        : { piecesPerPallet: results.piecesPerPallet }),
    };
  }
  return null;
};

/**
 * A quote list row: break prices and the top total need `prices.view`, costs `costs.view` and
 * margins `margins.view`.
 */
export const redactQuoteSummary = (user: StaffUser, q: QuoteSummary): QuoteSummary => {
  const sight = sightOf(user);
  if (sight.margins && sight.costs) return q;
  return new QuoteSummary({
    ...q,
    breaks: q.breaks.map((b) => redactBreak(b, sight)),
    topTotal: sight.prices ? q.topTotal : null,
    minMarginPct: sight.margins ? q.minMarginPct : null,
  });
};

/**
 * A page of quotes as `user` may ask for it: a sort by a price or the margin they can't see is
 * dropped (newest first), since the order alone would tell, and so would the cursor.
 */
export const visibleSort = (user: StaffUser, input: PageQuotesInput): PageQuotesInput => {
  const sight = sightOf(user);
  const by = input.sort?.by;
  const hidden =
    by === "margin" ? !sight.margins : (by === "unitPrice" || by === "total") && !sight.prices;
  if (!hidden) return input;
  const { sort: _, ...rest } = input;
  return rest;
};

/**
 * Pipeline totals: the values are selling values, so they are zero (not shown) without
 * `prices.view`; the counts stay.
 */
export const redactQuoteListSummary = (user: StaffUser, s: QuoteListSummary): QuoteListSummary =>
  user.can("prices.view")
    ? s
    : new QuoteListSummary({
        ...s,
        sentValue: 0,
        openValue: 0,
        weightedValue: 0,
        lostByReason: s.lostByReason.map((r) => new LostReasonCount({ ...r, value: 0 })),
      });

/** An email of a quote as `user` may see it: who it was addressed to needs `contacts.view`. */
const redactEmail = (contacts: boolean, e: QuoteEmail): QuoteEmail =>
  contacts
    ? e
    : new QuoteEmail({
        ...e,
        recipients: [],
        cc: [],
        withheld: [],
        detail: withoutContacts(e.detail),
      });

/** A multi-part quote: its parts' prices need `prices.view`. */
export const redactQuoteSet = (user: StaffUser, set: QuoteSet): QuoteSet =>
  user.can("prices.view")
    ? set
    : new QuoteSet({
        ...set,
        parts: set.parts.map((p) => ({
          ...p,
          prices: p.prices.map((b) => ({ ...b, unitPrice: null })),
        })),
      });

/**
 * A quote as `user` may see it: the break fields as in a summary, the inputs and results
 * only to staff who see the workings (`seesQuoteWorkings`), the results trimmed to their
 * one-time charges and pallet without `costs.view`, and manual prices and the prices each send and
 * version went out at only with `prices.view`. Who each send went to (customer emails)
 * needs `contacts.view`, as do phone numbers and emails in its notes, and the customer's
 * copy's ship-to address and attention (and phone numbers and emails in its note and special
 * instructions). The price per pallet needs `prices.view`. `canApprove` also needs `quotes.approve`.
 * The quote's buying rate goes with the workings, as does what a change of type left behind; its
 * selling divisor with `prices.view`.
 */
export const redactQuote = (user: StaffUser, q: Quote): Quote => {
  const sight = sightOf(user);
  const contacts = seesContacts(user);
  const workings = seesQuoteWorkings((p) => user.can(p));
  const canApprove = q.canApprove && user.can("quotes.approve");
  const whole = sight.margins && sight.costs && contacts && workings;
  const canTakeBackApproval = q.canTakeBackApproval && user.can("quotes.approve");
  if (whole && canApprove === q.canApprove && canTakeBackApproval === q.canTakeBackApproval) {
    return q;
  }
  return new Quote({
    ...q,
    breaks: q.breaks.map((b) => redactBreak(b, sight)),
    topTotal: sight.prices ? q.topTotal : null,
    minMarginPct: sight.margins ? q.minMarginPct : null,
    inputs: workings ? q.inputs : null,
    results: workings ? redactResults(q.results, sight) : null,
    priceOverrides: sight.prices ? q.priceOverrides : {},
    fxUSDCAD: workings ? q.fxUSDCAD : null,
    usdSell: sight.prices ? q.usdSell : null,
    aiConversion: redactAiConversion(q.aiConversion, sight.prices),
    ...(sight.prices ? {} : redactPriceHistory(q.priceHistory, q.lastPriced)),
    sends: q.sends.map(
      (send) =>
        new QuoteSend({
          ...send,
          recipients: contacts ? send.recipients : [],
          note: contacts ? send.note : withoutContacts(send.note),
          prices: sight.prices ? send.prices : [],
        }),
    ),
    emails: q.emails.map((e) => redactEmail(contacts, e)),
    // What a change of type left behind is read off the inputs, board and tooling costs included.
    events: workings
      ? q.events
      : q.events.map((e) =>
          e.action === "type_changed"
            ? new QuoteEvent({ ...e, note: e.note.split(TYPE_CHANGE_LOST)[0] ?? "" })
            : e,
        ),
    set: q.set === null ? null : redactQuoteSet(user, q.set),
    versions: sight.prices
      ? q.versions
      : q.versions.map((v) => new QuoteVersion({ ...v, prices: [] })),
    customerNotes: contacts ? q.customerNotes : withoutContacts(q.customerNotes),
    internalNotes: contacts ? q.internalNotes : withoutContacts(q.internalNotes),
    notesDoc: contacts
      ? q.notesDoc
      : q.notesDoc.map((b) => ({ ...b, text: withoutContacts(b.text) })),
    copy: new QuoteCopy({
      ...q.copy,
      palletPrice: sight.prices ? q.copy.palletPrice : null,
      ...(contacts
        ? {}
        : {
            shipToAddressId: null,
            attention: "",
            note: withoutContacts(q.copy.note),
            specialInstructions: withoutContacts(q.copy.specialInstructions),
          }),
    }),
    canApprove,
    canTakeBackApproval,
    priceApprovals: sight.prices
      ? q.priceApprovals
      : q.priceApprovals.map(
          (a) => new QuotePriceApproval({ ...a, unitPrice: null, minUnitPrice: null }),
        ),
  });
};

/** What changing a quote's type does, as `user` may see it: its prices need `prices.view`. */
export const redactQuoteTypeChange = (user: StaffUser, c: QuoteTypeChange): QuoteTypeChange =>
  sightOf(user).prices
    ? c
    : new QuoteTypeChange({
        ...c,
        breaks: c.breaks.map(
          (b) => new QuoteTypeChangeBreak({ ...b, unitPrice: null, newUnitPrice: null }),
        ),
      });

/** What emailing a quote did, as `user` may see it. */
export const redactQuoteEmailed = (user: StaffUser, r: QuoteEmailed): QuoteEmailed =>
  new QuoteEmailed({
    quote: redactQuote(user, r.quote),
    email: redactEmail(seesContacts(user), r.email),
  });

export const redactConvertResult = (user: StaffUser, r: ConvertQuoteResult): ConvertQuoteResult =>
  new ConvertQuoteResult({ ...r, quote: redactQuote(user, r.quote) });

/**
 * A quote's stock sheet as `user` may see it: its cost prices hex, so it goes, like the rate
 * tables, to staff who see costs or the workings.
 */
export const redactStockSheet = (user: StaffUser, s: StockSheet): StockSheet =>
  user.can("costs.view") || seesQuoteWorkings((p) => user.can(p))
    ? s
    : new StockSheet({ ...s, unitCost: null });

/**
 * The quoting setup as `user` may see it. The rate tables, price books and costing settings
 * are costs, which the engine also needs: staff who neither see costs nor see the workings
 * get no rate tables or books, the engine's defaults for the costing settings, and no Bank of
 * Canada rate (it is the buying FX). Pallet prices are selling prices (`prices.view`).
 */
export const redactQuotingSetup = (user: StaffUser, setup: QuotingSetup): QuotingSetup => {
  const settings = user.can("prices.view")
    ? setup.settings
    : {
        ...setup.settings,
        palletPrices: setup.settings.palletPrices.map((o) => ({ ...o, price: null })),
        usdPalletPrice: null,
        // A margin is one too, on prices they don't see.
        startingMargins: [],
      };
  if (user.can("costs.view") || seesQuoteWorkings((p) => user.can(p))) {
    return new QuotingSetup({ ...setup, settings });
  }
  return new QuotingSetup({
    settings: {
      ...settings,
      benefits: DEFAULT_SETTINGS.benefits,
      fxUSDCAD: DEFAULT_SETTINGS.fxUSDCAD,
      fxBufferPct: DEFAULT_SETTINGS.fxBufferPct,
      overheadPct: DEFAULT_SETTINGS.overheadPct,
    },
    rates: {},
    books: [],
    supplierRules: [],
    machines: [],
    fx: null,
  });
};
