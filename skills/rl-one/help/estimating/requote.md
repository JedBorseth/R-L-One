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
edit it) or on a quote already replaced by a requote (open the newest version).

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
   - **Today's costs**: reprices on today's board, chipboard and roll prices, labour and rates, on
     every quote type. A figure somebody typed on the quote (its own chipboard price, a crew) stays,
     and so do its margins and waste %: check those yourself. **Customer changed the design or
     quantities** starts here, because the prices sent were for the old design.
4. The new version takes today's exchange rates from the quoting settings. When this quote's
   own rates differ, tick **Keep this quote's exchange rates** to keep them instead
   ([Exchange rates](quote-editor.md#exchange-rates)).
5. Add **Detail** if useful (what they asked for, a competitor's price…).
6. Click **Make new version**. The new draft opens.
7. Change it, save, get it approved if needed, and [send it](send-a-quote.md).

## Good to know

- The original shows "Replaced by quote …" and its follow-up task moves to the new version once
  that is sent. The list shows "Version n of m".
- **Versions** on the quote's **History** tab lists every version with its date quoted, date sent, reason, prices
  and status; the one the customer approved is marked "Approved by customer".
- A won or lost quote is requoted the same way; it is never reopened.
- **Requote with the increase** on the "Price increase since this quote" banner opens this dialog
  with the increase already picked.
- A requote keeps the win chance, the customer's copy settings and the files on the **Documents**
  tab (artwork, drawings, the customer's emails).
- A requote won on an item already made becomes that item's next version.

## Related

- [Send a quote](send-a-quote.md)
- [Quote editor](quote-editor.md)
