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
import { DEFAULT_SETTINGS, isRecord, quoteFreight, storedOtherPrice } from "@rl-one/domain/quoting";
import { redactAiConversion } from "../shared/AiConversions.ts";
import { seesContacts, shownBy, withoutContacts } from "../shared/Contacts.ts";
import { onlyGiven } from "../shared/sqlParts.ts";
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

const seesWorkings = (user: StaffUser) => seesQuoteWorkings((p) => user.can(p));

/** `shownBy` for a list. */
export const eachShownBy = <A>(blank: (user: StaffUser, answer: A) => A) =>
  shownBy((user, answers: ReadonlyArray<A>) => answers.map((answer) => blank(user, answer)));

const redactBreak = (b: QuoteBreak, sight: Sight): QuoteBreak =>
  new QuoteBreak({
    ...b,
    ...(sight.costs ? {} : { unitCost: null }),
    ...(sight.prices
      ? {}
      : { calcUnitPrice: null, unitPrice: null, total: null, deliveredUnitPrice: null }),
    ...(sight.margins ? {} : { marginPct: null }),
  });

/** Starts the part of a `type_changed` event's note that names what did not carry across. */
export const TYPE_CHANGE_LOST = ". Not carried across: ";

/**
 * The stored CalcResult as `sight` allows: whole with costs; with prices, its one-time charges,
 * how it packs on pallets, its freight and its second price, which the customer's copy prints.
 */
const redactResults = (results: unknown, sight: Sight): unknown => {
  if (sight.costs && sight.prices) return results;
  if (!sight.prices || !isRecord(results)) return null;
  const { oneTime, pallet, piecesPerPallet } = results;
  const freight = quoteFreight(results);
  return onlyGiven({
    oneTime: oneTime ?? [],
    pallet,
    otherPrice: storedOtherPrice(results) ?? undefined,
    freight: freight.length === 0 ? undefined : freight,
    piecesPerPallet,
  });
};

/** What a quote shows of its prices, in a list and on its own. */
const redactTotals = (q: Quote | QuoteSummary, sight: Sight) => ({
  breaks: q.breaks.map((b) => redactBreak(b, sight)),
  topTotal: sight.prices ? q.topTotal : null,
  minMarginPct: sight.margins ? q.minMarginPct : null,
});

/**
 * A quote list row: break prices and the top total need `prices.view`, costs `costs.view` and
 * margins `margins.view`.
 */
export const redactQuoteSummary = (user: StaffUser, q: QuoteSummary): QuoteSummary => {
  const sight = sightOf(user);
  if (sight.margins && sight.costs) return q;
  return new QuoteSummary({ ...q, ...redactTotals(q, sight) });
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
 * A quote as `user` may see it: the inputs, buying rate and results only to staff who see the
 * workings (`seesQuoteWorkings`), every price only with `prices.view`, and who it went to, its
 * ship-to address and the phone numbers and emails in its notes only with `contacts.view`.
 */
export const redactQuote = (user: StaffUser, q: Quote): Quote => {
  const sight = sightOf(user);
  const contacts = seesContacts(user);
  const workings = seesWorkings(user);
  const canApprove = q.canApprove && user.can("quotes.approve");
  const whole = sight.margins && sight.costs && contacts && workings;
  const canTakeBackApproval = q.canTakeBackApproval && user.can("quotes.approve");
  if (whole && canApprove === q.canApprove && canTakeBackApproval === q.canTakeBackApproval) {
    return q;
  }
  return new Quote({
    ...q,
    ...redactTotals(q, sight),
    results: workings ? redactResults(q.results, sight) : null,
    aiConversion: redactAiConversion(q.aiConversion, sight.prices),
    ...(workings
      ? {}
      : {
          inputs: null,
          fxUSDCAD: null,
          // What a change of type left behind is read off the inputs, board and tooling costs too.
          events: q.events.map((e) =>
            e.action === "type_changed"
              ? new QuoteEvent({ ...e, note: e.note.split(TYPE_CHANGE_LOST)[0] ?? "" })
              : e,
          ),
        }),
    ...(sight.prices
      ? {}
      : {
          priceOverrides: {},
          usdSell: null,
          ...redactPriceHistory(q.priceHistory, q.lastPriced),
          versions: q.versions.map((v) => new QuoteVersion({ ...v, prices: [] })),
          priceApprovals: q.priceApprovals.map(
            (a) => new QuotePriceApproval({ ...a, unitPrice: null, minUnitPrice: null }),
          ),
        }),
    ...(contacts
      ? {}
      : {
          customerNotes: withoutContacts(q.customerNotes),
          internalNotes: withoutContacts(q.internalNotes),
          notesDoc: q.notesDoc.map((b) => ({ ...b, text: withoutContacts(b.text) })),
        }),
    sends: q.sends.map(
      (send) =>
        new QuoteSend({
          ...send,
          ...(contacts ? {} : { recipients: [], note: withoutContacts(send.note) }),
          ...(sight.prices ? {} : { prices: [] }),
        }),
    ),
    emails: q.emails.map((e) => redactEmail(contacts, e)),
    set: q.set === null ? null : redactQuoteSet(user, q.set),
    copy: new QuoteCopy({
      ...q.copy,
      ...(sight.prices ? {} : { palletPrice: null }),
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
  user.can("costs.view") || seesWorkings(user) ? s : new StockSheet({ ...s, unitCost: null });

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
  if (user.can("costs.view") || seesWorkings(user)) {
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
