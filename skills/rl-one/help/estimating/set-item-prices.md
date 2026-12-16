---
title: Set an item's price breaks, minimums and charges
summary: Type an item's quantity breaks and prices, set a minimum order value per break, and add plates, dies and other charges.
screens: ["/specs/$specNo"]
roles: [estimating, sales, manager, admin]
---

# Set an item's price breaks, minimums and charges

An item is sold at its price breaks: a quantity and a price at each. An order takes the price of
the highest break at or below its quantity. Breaks usually come from the quote or from costing
the item; you can also type them.

## Where

On the item page, the **Price breaks** and **Additional charges** panels.

- **Edit** price breaks and charges: `estimating.edit` and `prices.view` (Sales / CSR,
  Estimating, Manager, Admin), only on the latest version while pending or unapproved.
- **Minimums**: `prices.edit` (Estimating, Manager, Admin), at any status.

## Price breaks

1. On **Price breaks**, click **Edit**.
2. For each break type the **Quantity**, the **Cost / 1,000** (shown with `costs.view`) and the
   **Price** (each, or per 1,000 when the item's selling price unit is per thousand). Up to 10
   breaks; **Add break** adds a row, the bin removes one.
3. Click **Save breaks**.

A break that keeps its quantity keeps its fixed-price pin and its minimum.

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
   (**Per order** or **Each**) and the **Price**. If the charge changes with quantity, type an
   amount under a break's column; blank takes the price.
3. **Add charge** for more; **Save charges**.

Orders for the item carry these charges.

## Good to know

- An item is approved at its prices: every break needs a price before **Approve** works.
- To price from the board books and rates instead of typing, use [Cost it](cost-an-item.md).
- Approved and live items can't be edited; their prices change only through a customer price
  increase (Sales → Price increases) or a [new version](change-an-approved-item.md).
- A converted quote's break prices are pinned (a pin icon): a recost keeps them.

## Coming from OrderlineBOX

Replaces the prices tab of Specifications (`PCKt001`). OrderlineBOX had one minimum job value for
the system and one per style, with no effect on orders; RL One sets a minimum per break.

## Related

- [Approve an item](approve-an-item.md)
- [Item page](item-page.md)
