---
title: Orders in US dollars
summary: How a customer on US dollars is ordered and invoiced in US dollars, at the US$ selling divisor fixed on each order, and how totals treat them.
screens: ["/orders/new", "/orders/$orderNo", "/invoices"]
roles: [sales, estimating, accounts, manager, admin]
---

# Orders in US dollars

A customer whose **Currency** is USD is ordered and invoiced in US dollars. RL One's quotes,
quantity breaks and costs are in Canadian dollars; each order turns them into US dollars at the
**US$ selling divisor** and keeps that rate for good, so the invoice matches what was ordered.

## Where

Set the account's currency on [Add a customer](add-a-customer.md) or
[Edit a customer](edit-a-customer.md). The divisor is on Estimating → Setup → Machines and rates → **Quoting rates**,
**US$ selling divisor** (C$ per US$). It is always typed in; it never follows the Bank of Canada
rate, which is only for buying US$ board.

## What happens

- **A new order** for a USD account is in US dollars at today's divisor; an order made by
  converting a quote takes the quote's own divisor instead. The order shows
  **In USD** beside its status, and Details shows **Currency**: "USD at C$1.32 = US$1".
- **Each line's price** comes from, in order:
  1. the customer's price list in US dollars, as it is;
  2. the quote's US$ price, when the order comes from converting a quote;
  3. otherwise the Canadian break or price list ÷ the divisor.

  It is rounded as a quote's US$ price is (3 decimals) and then fixed on the
  line. While entering, the line says "In USD: Canadian prices converted at C$… = US$1", and
  the price box reads "(USD)".
- **To see both prices before ordering**, open the item: its price breaks show **Price (CAD)** and
  **Price (USD)** side by side, the USD one being what an order for that quantity gets today
  ([Item page](../estimating/item-page.md#price-breaks-for-a-us-dollar-customer)).
- **Typed prices, charges and freight** on a USD order are US dollars.
- **What the item keeps in Canadian dollars** is turned into US dollars at the order's rate: its
  pallet price, the one-time charges of its quote that order entry fills in, and the minimum
  order value a line is held to. A line shows the converted pallet price before you save, and you
  can type a US dollar one over it, then or later with **Edit pallet price** on the order's
  Charges panel ([Charges on an order](order-charges.md#pallets)).
- **The standard US$ price per pallet**, when one is set (Estimating → Setup → Machines and rates →
  **Quoting rates**, **US$ price per pallet**), is what every US$ order line starts at instead of
  the item's price converted; the line says "The standard US$ price per pallet". A price typed on
  the order still wins, and an item with no pallet charge still has none. An order made from a
  quote keeps the quote's pallet price. Blank, there is no standard. Changing it changes no order
  already entered.
- **Lines added later, amendments and freight** use the order's own rate, not today's.
- **Changing the divisor** affects orders entered after the change only. **Changing the
  account's currency** affects new orders only; orders already entered keep theirs.
- **The first order of an item** starts the customer's price list in US dollars.

## Invoices and credits

- A shipment's invoice carries the order's prices, currency and rate: nothing is converted
  again. Lines of a US$ order and a C$ order can't go on the same BOL ("…are in different
  currencies: ship them on separate BOLs").
- A [credit note](../despatch-finance/raise-a-credit-note.md) keeps its invoice's currency and
  rate.
- A [manual invoice](../despatch-finance/raise-a-manual-invoice.md) for a USD account is in US
  dollars: at the order's rate when it names an order, else at today's divisor.
- The [invoice export](../despatch-finance/invoice-export.md) has **Currency** and **Exchange
  Rate** columns.

## Good to know

- **Totals are in C$.** The dashboard, the order book's values, the invoice list's totals and
  the morning numbers add a US$ order or invoice in at its own rate, so US and Canadian dollars
  are never added together. Their descriptions say "C$; US$ orders and invoices at their
  order's rate".
- Costs and margins stay in Canadian dollars.
- RL One sells in Canadian and US dollars only: an account on another currency can't be ordered
  for until its currency is changed.
- Orders entered before orders had a currency keep their prices as they were.

## Coming from the old system

The old system kept an exchange rate on every spec and a currency on the customer. RL One keeps
one selling divisor, typed in on Setup, and fixes it on each order
([departures](../../../../docs/departures.md), "US dollar orders are priced at the selling
divisor and keep it").

## Related

- [How an order line is priced](how-a-line-is-priced.md)
- [A sales order](sales-order-record.md)
- [Quoting rates](../estimating/quoting-rates.md)
