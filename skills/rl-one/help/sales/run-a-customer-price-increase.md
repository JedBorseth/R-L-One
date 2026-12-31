---
title: Run a customer price increase
summary: Raise selling prices for chosen customers by a % from an effective date, check the impact, approve, raise the open orders, and undo if needed.
screens: ["/price-increases", "/price-increases/$id"]
roles: [estimating, manager, admin]
---

# Run a customer price increase

When RL Packaging raises its prices, it writes to each customer that prices go up from a date.
A customer increase sets the new prices for those customers and applies them to what ships from
that day, open orders included.

## Where

Sales → Pricing → **Price increases** → **Customer increase**. Needs `prices.edit` (Order desk,
Quoting, Manager, Admin).

## Steps

1. Press **Customer increase**. Give it a **Name**, an **Effective date** and a **Default
   increase** %, and press **Create draft**. The draft opens.
2. Add the customers it covers: **Add customer** (search by name or code; it stays open to add
   several), or **All customers with live items**.
3. Give any customer a different % if needed. A % that differs from the default needs a
   **Reason**. Remove a customer with its remove button.
4. Under **Items it raises**, limit it if needed: **Style**, **Products** (All, Corrugated only,
   Non-corrugated only), **Item status** (Live and approved, Live only, Pending only), **Raised
   before** a date, **Only items with stock**. Under **Items left out** and **Materials left out**,
   click **Leave out** to pick single items, or board grades whose items keep their price. Tick **Include prospects** to cover prospects too.
5. Press **Save draft**. Read **Impact**: the revenue it brings in a year on last year's sales
   (of the items it raises, when you limit it), the board cost increase it answers, and each
   customer's share.
6. Press **Letters** to check each customer's letter (see
   [Price increase letters](price-increase-letters.md)).
7. Press **Approve increase**, read what it changes, and confirm.

## What approving does

- Each covered customer's current selling prices go up by their %: the quantity-break prices of
  their live or approved items, and their customer price lists (deliver-to lists included). A
  raised deliver-to list needs approving against cost again.
- New prices are rounded in the unit the item is priced in: a price each to 3 decimals, a
  price per 1,000 to 3 decimals under $10 and to the cent from $10, a lot price to the cent.
- When an item has a newer version still being worked on, the version on sale goes up, and so do
  the newer version's prices that are still the same. A price already changed on it stays.
- A new version or a copy made after approving carries the increase: the old price until the
  effective date, the new one after. A copy for another customer starts at today's price.
- What ships **before** the effective date bills the old prices; what ships on or after it bills the
  new ones, whenever the order was entered. Quotes and invoices already raised are not changed.
- Until the date, the item page and the price lists show today's price with the new one under it
  ("$… from 02/01/27"), and a new order line due on or after the date says what it will bill.
- Every old and new price is kept.
- The status is **Approved** until the date, then **In effect**.

## Open orders

Once approved, the increase shows **Open orders to raise**: order lines entered before it with goods
still to ship, each with its **Price now** and **New price**. **How** says where the new price comes
from.

1. Untick any line that isn't to go up. A price typed on the order starts unticked: tick it only if
   the customer has agreed.
2. From the effective date, press **Raise prices (n)** and confirm.
3. To hold a line at the old price, tick it, press **Keep the old price (n)** and give a **Reason**.
   You can do this before the date too.

If nobody does this, a line priced from the price list still goes up when it ships on or after the
date, and a line with a typed price ships at that price. On a blanket order each release bills by the
day it ships. A shipment dated before the increase bills the old price, even if you enter it later.
Sales → Pricing → **Price increases** says when an increase in effect still has lines waiting.

Items and materials left out of the increase are not listed and keep their price.

## Undo

**Undo** on an approved increase puts every price it raised back and makes it a draft again. Open
orders entered before it and raised to it go back too; what they already shipped stays as billed. It is
refused if any of those prices has changed since (a later increase, a price edit, or a new item
version from a won quote).

## Good to know

- Leaving with changes you haven't saved asks first. If someone else changed the draft while you
  had it open, **Save draft** is refused: note your changes, press **Discard** to see theirs, and
  make yours again.
- Increases for one customer take effect in date order: one can't be approved with a date before
  another approved increase for that customer.
- A customer who should keep the old price on an order: roll that order back
  ([Roll an order back to the old price](roll-back-a-price-increase.md)).
- **Already in the prices (record only)**: for an increase the prices already include, such as
  one from before RL One. Recording it changes no price and sends no letter, but a reorder will
  show it among the increases since the last order. The button reads **Record increase**.
- Prospects are left out unless **Include prospects** is ticked; a prospect on the list must be
  removed or the box ticked before you save.
- RL One never emails the letters by itself: once the increase is approved, email them from
  **Letters**, each after a look at it ([price increase letters](price-increase-letters.md)).

## Coming from the old system

Replaces Selling Prices - Global Change (`PCKm004`), with its limits by style, corrugated or not,
spec status, stock and date. The old system changed prices at once and for good.

## Related

- [Price increases](price-increases.md)
- [Price increase letters](price-increase-letters.md)
- [Quotes](../estimating/quotes-list.md): a requote, or converting the quote, can carry the increase.
