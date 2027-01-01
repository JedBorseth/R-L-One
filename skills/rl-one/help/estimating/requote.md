---
title: Requote
summary: Make a new version of a sent, won or lost quote to change its prices or design, keeping the original as sent.
screens: ["/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Requote

A sent quote is kept exactly as the customer got it. To change anything, requote it: RL One
makes a new draft under the next version number (`ZZ1001` → `ZZ1001.1`), linked to the
original, for you to change and send.

## Where

On a sent, won or lost quote, **Requote**. Needs `estimating.edit`. Not offered on a draft (just
edit it), on a quote already replaced by a requote (open the newest version), or while a requote of
it is still a draft (the quote links to it).

## Steps

1. Click **Requote**.
2. Pick **Why requote?**: Pricing missed the mark, Price increase, Customer changed the design or
   quantities, Quote expired, or Other. (A sent quote past its validity starts on Quote
   expired.)
3. Pick where the prices **Start from**:
   - **The prices sent**: keeps the customer's prices as typed prices, to adjust from. A break
     sent at the minimum order value keeps its exact price and total. They say **as last sent**, and
     turn amber as **old** when you change the size, board or quantities: click **Recalculate** there.
   - **The prices sent plus the price increase since** (only when a customer price increase has
     taken effect since the quote): raises each price by that increase.
   - **Today's costs**: works every price out again, typed ones included, on today's board, chipboard and roll prices, labour and rates, on
     every quote type. A figure somebody typed on the quote (its own chipboard price, a crew) stays,
     and so do its margins and waste %: check those yourself. **Customer changed the design or
     quantities** starts here, because the prices sent were for the old design.
4. The new version takes today's exchange rates from the quoting settings. When this quote's
   own rates differ, tick **Keep this quote's exchange rates** to keep them instead
   ([Exchange rates](quote-editor.md#exchange-rates)).
5. Add **Detail** if useful (what they asked for, a competitor's price…).
6. Click **Make new version**. The new draft opens.
7. Check each price against the old one: under **Price each** it says "was $3.000, 12% less". A
   price lower than the customer already has is also named under **Check the prices**, to you and
   to the approver.
8. Change it, save, get it approved if needed, and [send it](send-a-quote.md).

## Good to know

- **The original stays open until the new version is sent.** The customer still holds it, so it can be
  won, lost or converted meanwhile. Once the new version is sent, the original shows "Replaced by
  quote …" and its follow-up task moves over. The list shows "Version n of m".
- **Versions** on the quote's **History** tab lists every version with its date quoted, date sent, reason, prices
  and status; the one the customer approved is marked "Approved by customer".
- A won or lost quote is requoted the same way; it is never reopened.
- **Requote with the increase** on the "Price increase since this quote" banner opens this dialog
  with the increase already picked. On an old quote whose price was not read, the banner says so
  instead of giving a price quoted and what a reorder would cost.
- A requote keeps the win chance, the customer's copy settings and the files on the **Documents**
  tab (artwork, drawings, the customer's emails).
- A requote won on an item already made becomes that item's next version.
- **Tooling already paid.** When the item has been ordered, its die, plates and tooling are not
  billed again: the new version says "Tooling already paid on order …" and the customer's copy
  "already paid". It doesn't matter which came first: a new version started before the original was
  ordered drops those charges once the order exists, and its **History** says so.
  If that order is cancelled before it is invoiced, or the charge is taken off it, a quote not yet
  converted bills the tooling again and says "Order … was cancelled, so the tooling is billed here". If the job needs a new one (the design changed), set its status back to **New** beside its
  cost. [Duplicate](quote-editor.md) for the same customer does the same.

## Related

- [Send a quote](send-a-quote.md)
- [Quote editor](quote-editor.md)
