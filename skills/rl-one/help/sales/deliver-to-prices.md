---
title: Set prices for a delivery address
summary: Give one of a customer's delivery addresses its own price list for a part, and approve its prices against cost.
screens: ["/prices", "/customers/$code"]
roles: [estimating, manager, admin]
---

# Set prices for a delivery address

When a customer pays a different price for goods sent to one of its sites, give that delivery
address its own price list (a **deliver-to price**). Orders delivered there take their price
from it before the customer's default list.

## Where

- Sales → Pricing → **Customer prices** (or the customer's **Prices** tab) → **Deliver-to price** on the
  part's default list; or
- the customer's **Delivery addresses** tab → **Prices** on the address card.

Needs `prices.edit` (Order desk, Quoting, Manager, Admin).

## Start a deliver-to list

1. On the part's default list, press **Deliver-to price**. (From an address card, press
   **Prices**, then choose a part under the add list.)
2. **Deliver to**: choose the delivery address (already set when you start from the address).
3. The bands start as the default list's. Change them as in
   [Change a customer's prices](change-customer-prices.md).
4. Give a **Reason** and press **Save prices**.

## Check the margins

On a deliver-to list, **Margins** (needs `costs.view` as well) shows each band's **Cost each**
from the item's costed quantity breaks, the cost it was **Approved at**, and the **Price each**.

1. Type an **Allowance** (markup) or a **Margin** and the price is worked out, or type the price
   and they are worked out.
2. **Recost** moves each price onto today's cost at the allowance it was approved at.
3. **Approve prices** saves the prices and the costs they were set against, with who approved.

## Good to know

- A band with no cost means the item has no costed quantity break: cost the item first.
- On a US dollar list the costs show in US dollars, converted at the US$ selling rate.
- Changing the bands later, or a price increase, clears the approval ("Not approved against cost
  since the prices last changed"). It never stops an order.
- A quoted break for exactly the ordered quantity still wins over a deliver-to list
  ([How an order line is priced](how-a-line-is-priced.md)).
- Changing an order's delivery address after it is entered does not re-price its lines.
- A customer price increase raises deliver-to lists too.

## Coming from the old system

Replaces Deliver-to prices (`PCKt001dd`) and their price approval (`PCKt015a`), which RL
Packaging did not use in the old system.

## Related

- [Manage delivery addresses](delivery-addresses.md)
- [Customer prices](customer-prices.md)
