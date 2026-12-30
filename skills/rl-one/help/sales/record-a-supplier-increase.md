---
title: Record a supplier increase
summary: Raise a board supplier's price book by a %, or record an increase its list already includes, so quotes cost at the new board prices.
screens: ["/price-increases", "/price-increases/$id"]
roles: [estimating, manager, admin]
---

# Record a supplier increase

When a board mill or supplier puts its prices up, record it here. Applying it raises that
supplier's board price book, which new quotes cost from, and its yearly cost feeds the impact
check of the customer increase you raise in answer.

## Where

Sales → Pricing → **Price increases** → **Supplier increase**. Needs `prices.edit` (Order desk,
Quoting, Manager, Admin); picking the price book needs `costs.view`.

## Steps

1. Press **Supplier increase**.
2. **Price book**: the supplier's board price book.
3. **Increase**: the %. **Effective date**: when it applies.
4. If the supplier's new list is already loaded in the book, tick **Already in the price list
   (record only)**: nothing in the book changes, but the increase still counts in the board cost
   of a customer increase's impact.
5. Otherwise choose what it raises:
   - every grade (**Raise every grade**), or tick only some grades;
   - **Also raise set-up charges** (only when every grade is raised);
   - **Rounding** of the new grade prices: None, To the nearest dollar, Up to the next dollar,
     Down to the dollar.
6. **Name** (filled in for you if left blank) and **Note** (such as the supplier's letter).
7. Press **Create draft**. The draft opens with the grade prices before and after.
8. Press **Apply increase** and confirm. (A record-only one says **Record increase**.)

## What applying does

- Raises the book's grade prices, $/MSF adders and small-sheet adders by the % (only the ticked
  grades' prices when some are ticked). Percentage surcharges never change.
- Keeps the previous prices, so **Undo** can put the book back exactly, as long as the book
  hasn't been changed since. If it has, restore an earlier version from the book's history.
- With an effective date after today, the book keeps its prices until that day and then goes up by
  itself. The increase reads **Waiting** until then; **Undo** before the day just makes it a draft
  again.
- Quotes costed before keep their costs; new quotes use the new prices.

## Which items and quotes it hurts

**Affected by this price change** on the increase lists the items and open quotes whose margin falls
under a target with it, worst first ([more](../estimating/update-board-prices.md#which-items-and-quotes-it-hurts)).

## Good to know

- A supplier increase changes no customer's price. Raise those with a
  [customer increase](run-a-customer-price-increase.md).
- The book itself is kept under Setup → Board and styles → **Board prices** ([Board prices](../estimating/update-board-prices.md)).

## Coming from the old system

Replaces Material Prices - Global Change (`PCKs005`), including raising only some grades and
rounding. The old system couldn't undo it.

## Related

- [Price increases](price-increases.md)
- [Run a customer price increase](run-a-customer-price-increase.md)
