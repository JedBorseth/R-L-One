import { rpc } from "./support.ts";

/**
 * A quote, and what staff do with it. Each call about a quote takes the quote itself, or its
 * number, then what the call says: `saveQuote(quote, { title: "ZZ tray" })`.
 */

type Which = number | { readonly quoteNo: number };
const on = (quote: Which) => ({ quoteNo: typeof quote === "number" ? quote : quote.quoteNo });

type Payload<Call extends (payload: never, ...more: never) => unknown> = Parameters<Call>[0];
type More<
  Call extends (payload: never, ...more: never) => unknown,
  Said extends string = never,
> = Omit<Payload<Call>, "quoteNo" | Said>;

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
