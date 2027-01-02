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
import { seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { onlyGiven } from "../shared/sqlParts.ts";
import { redactPriceHistory } from "../specs/priceHistory.ts";

interface Sight {
  readonly prices: boolean;
  readonly costs: boolean;
  readonly margins: boolean;
}

const sightOf = (user: StaffUser): Sight => {
  const prices = user.can("prices.view");
  const costs = user.can("costs.view");
  return { prices, costs, margins: prices && user.can("margins.view") };
};

const seesWorkings = (user: StaffUser) => seesQuoteWorkings((p) => user.can(p));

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
 * With prices: its one-time charges, how it packs on pallets, its freight and its second price,
 * which the customer's copy prints.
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

const redactTotals = (q: Quote | QuoteSummary, sight: Sight) => ({
  breaks: q.breaks.map((b) => redactBreak(b, sight)),
  topTotal: sight.prices ? q.topTotal : null,
  minMarginPct: sight.margins ? q.minMarginPct : null,
});

export const redactQuoteSummary = (user: StaffUser, q: QuoteSummary): QuoteSummary => {
  const sight = sightOf(user);
  if (sight.margins && sight.costs) return q;
  return new QuoteSummary({ ...q, ...redactTotals(q, sight) });
};

/**
 * A sort by a price or margin they can't see is dropped, since the order alone would tell, and so
 * would the cursor.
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

/** The inputs, buying rate and results go only to staff who see the workings. */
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

export const redactQuoteTypeChange = (user: StaffUser, c: QuoteTypeChange): QuoteTypeChange =>
  sightOf(user).prices
    ? c
    : new QuoteTypeChange({
        ...c,
        breaks: c.breaks.map(
          (b) => new QuoteTypeChangeBreak({ ...b, unitPrice: null, newUnitPrice: null }),
        ),
      });

export const redactQuoteEmailed = (user: StaffUser, r: QuoteEmailed): QuoteEmailed =>
  new QuoteEmailed({
    quote: redactQuote(user, r.quote),
    email: redactEmail(seesContacts(user), r.email),
  });

export const redactConvertResult = (user: StaffUser, r: ConvertQuoteResult): ConvertQuoteResult =>
  new ConvertQuoteResult({ ...r, quote: redactQuote(user, r.quote) });

/** Its cost prices hex. */
export const redactStockSheet = (user: StaffUser, s: StockSheet): StockSheet =>
  user.can("costs.view") || seesWorkings(user) ? s : new StockSheet({ ...s, unitCost: null });

/**
 * The rate tables, price books and costing settings are costs, which the engine also needs: staff
 * who see neither costs nor the workings get the engine's defaults, and no Bank of Canada rate (it
 * is the buying FX).
 */
export const redactQuotingSetup = (user: StaffUser, setup: QuotingSetup): QuotingSetup => {
  const settings = user.can("prices.view")
    ? setup.settings
    : {
        ...setup.settings,
        palletPrices: setup.settings.palletPrices.map((o) => ({ ...o, price: null })),
        usdPalletPrice: null,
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
