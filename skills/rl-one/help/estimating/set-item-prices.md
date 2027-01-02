---
title: Set an item's price breaks, minimums and charges
summary: Type an item's quantity breaks and prices, set a minimum order value per break, and add plates, dies and other charges.
screens: ["/specs/$specNo"]
roles: [estimating, sales, manager, admin]
---

# Set an item's price breaks, minimums and charges

An item is sold at its price breaks: a quantity and a price at each. An order takes the price of the
highest break at or below its quantity ([How an order line is priced](../sales/how-a-line-is-priced.md)).
Breaks usually come from the quote or from costing the item; you can also type them, and change
them whenever you want, on an approved or live item too.

## Where

On the item page, the **Price breaks** and **Additional charges** panels.

- **Edit** price breaks and charges: `prices.edit` (Order desk, Quoting, Manager, Admin), on any
  version at any status, until the item is archived. Sales / CSR can too, but only on the latest
  version while it is pending or unapproved and never ordered.
- **Minimums**: `prices.edit` (Order desk, Quoting, Manager, Admin), at any status.

## Price breaks

1. On **Price breaks**, click **Edit**.
2. For each break type the **Quantity**, the **Cost / 1,000** (shown with `costs.view`) and the
   **Price** (each, or per 1,000 when the item's selling price unit is per thousand). Up to 10
   breaks; **Add break** adds a row, the bin removes one.
3. Click **Save breaks**. If a break sells for less than it costs, RL One asks first: **Change the
   price** or **Save below cost** (for staff who see costs).

Prices, costs and minimums are always typed in Canadian dollars, for a US dollar customer too: the
item page then shows the USD price beside the CAD one
([Item page](item-page.md#price-breaks-for-a-us-dollar-customer)).

A break that keeps its quantity keeps its fixed-price pin and its minimum.

On an approved or live item:

- New orders take the new prices; orders already entered keep theirs (amend the order line to
  change one).
- The item needs at least one break, and a price on every break.
- A price list set for the customer is not changed. Where there is one, an order for a quantity that
  isn't a break is priced from it, so [change it too](../sales/change-customer-prices.md) if those
  orders should pay the new price.
- A newer version keeps its own prices: change them there as well before you approve it.
- The item's **History** tab keeps who changed each price, when, and what it was before.

## Minimum order values

1. On **Price breaks**, click **Minimums**.
2. Type the smallest order value (quantity × price) for each break; leave a break blank for no
   minimum.
3. Click **Save**.

Order entry then refuses a line worth less than its break's minimum unless someone accepts it;
the order keeps who did.

## Additional charges

1. On **Additional charges**, click **Edit**.
2. For each charge give a **Description** (Print plates, Cutting die…), how it is **Charged**
   (**Once** or **Each**) and the **Price**. If the charge changes with quantity, type an
   amount under a break's column; blank takes the price.
3. **Add charge** for more; **Save charges**.

A **Once** charge that came from a quote is offered on the item's first order only, not on repeats.

## Good to know

- An item is approved at its prices: every break needs a price before **Approve** works.
- To price from the board books and rates instead of typing, use [Cost it](cost-an-item.md).
- An approved or live item's prices and charges change in place, and so does its design
  ([Change an approved item](change-an-approved-item.md)). It can be recosted only after its design
  changed; otherwise a recost needs a new version.
- To raise all of a customer's prices at once, use a customer price increase (Sales → Price
  increases). Once you change a price it raised, that increase can't be undone.
- A converted quote's break prices are pinned (a pin icon): a recost keeps them.

## Coming from the old system

Replaces the prices tab of Specifications (`PCKt001`). The old system had one minimum job value for
the system and one per style, with no effect on orders; RL One sets a minimum per break.

## Related

- [Approve an item](approve-an-item.md)
- [Print an item's approved prices](print-item-prices.md)
- [Item page](item-page.md)
