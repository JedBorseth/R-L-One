---
title: Customer prices
summary: Every customer's price lists (price bands per part, default and deliver-to) and the latest price changes with their reasons.
screens: ["/prices"]
roles: [sales, estimating, accounts, manager, admin]
---

# Customer prices

What each customer pays for each of their parts. A repeat order takes its price from here when
the quantity isn't one that was quoted exactly.

## Where

Sales → Pricing → **Customer prices**. Needs `prices.view` (Sales / CSR, Order desk, Quoting,
Accounts, Manager, Admin). Changing prices needs `prices.edit` (Order desk, Quoting, Manager,
Admin).

## What it shows

**Price lists**, up to 200 at a time:

| Column | What it is |
| --- | --- |
| Customer | The name, with the account code. |
| Part | The part number (the item once ordered). |
| Customer part | The customer's own reference for it. |
| Deliver to | **Default**, or the delivery address (#2 Main depot) for a deliver-to list. |
| Description, Currency | Of the list. |
| Bands | Each band's starting quantity and price each, a US dollar one with its CAD figure. A list with one price from the first piece says "at any quantity". |
| Live | Live lists price orders; inactive ones don't. |

On a phone each list is two columns: the item with its customer, and its bands with the buttons
under them. **Export CSV** still saves every column.

Filters: **Search** (the customer, the part, the customer's part or the description; a size works
with or without spaces), **Customer** (by name), and **Include inactive** to show lists that are not live.

**Recent price changes**, the latest 50: when, customer, part, customer part, deliver to, the
band's **From qty**, **Old price**, **New price** and the **Reason**.

## Actions (with `prices.edit`)

- Click a row, or **Edit prices**: change its bands, description, currency or live flag. See
  [Change a customer's prices](change-customer-prices.md).
- **Deliver-to price** (on a default list): start a list for one of the customer's delivery
  addresses. See [Set prices for a delivery address](deliver-to-prices.md).
- **Margins** (on a deliver-to list, needs `costs.view` too): check and approve its prices
  against cost.

## Good to know

- A part's price list is made by the item's **first order**, at the price that order took.
  There is no "new price list" button: order the item first, then adjust its bands here.
- The same lists show on each customer's record, **Prices** tab.
- Prices are per piece, whatever unit the item is priced in on orders. An item priced each shows 3
  decimals (1.500). One priced per 1,000 or for the lot shows up to 5: $87.65 per 1,000 reads 0.08765. A lot's price shared over its pieces is kept to more decimals
  than are shown, so a repeat order is charged the same lot price.
- A customer price increase raises every live list of the customers it covers; see
  [Run a customer price increase](run-a-customer-price-increase.md). Until it starts, a band shows
  today's price with the new one beside it: "from 0: $1.500 ($1.650 from 02/01/27)". **Edit prices**
  holds the new price, and a price you change there applies at once.

## Coming from the old system

Replaces the customer special prices ("XRef Price Bands", `PCKt001dx`) and their history
(`SOPm005h`), and the deliver-to prices of `PCKt001dd`.

## Related

- [How an order line is priced](how-a-line-is-priced.md)
- [Change a customer's prices](change-customer-prices.md)
- [Price increases](price-increases.md)
