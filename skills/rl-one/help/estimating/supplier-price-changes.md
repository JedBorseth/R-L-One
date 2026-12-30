---
title: Supplier price changes
summary: Move one supplier's board purchase prices together by a % or an amount per MSF, preview every band, apply with a reason, now or from a later day, and look back at past changes.
screens: ["/setup/supplier-prices"]
roles: [manager, admin, estimating, purchasing, accounts]
---

# Supplier price changes

Change a supplier's board **purchase** prices (the area bands on Board grades) all at once, and
see every price band before and after. Quotes and items do not cost from these: they cost from
the price books on [Board prices](board-price-books.md).

## Where

Setup → Board and styles → **Supplier price changes**. Needs `costs.view` to open and preview (Order
desk, Quoting, Purchasing, Accounts, Manager, Admin); **Apply change** needs `rates.edit` (Quoting,
Manager, Admin).

## Steps

1. Under **New change**, pick the **Supplier**.
2. Pick the **Change**: **By a %** (e.g. `5` or `-2.5`) or **By an amount per MSF** (e.g.
   `3.50`), and type it.
3. Pick **Rounding**: No rounding, Nearest whole unit, Up to the next unit, or Down to the unit.
4. Optionally limit it with **Grades containing** (text in the grade, e.g. `ECT 32`); blank means
   every grade.
5. Click **Preview**. Each matching grade is listed with its currency, its bands now (per MSF)
   and the new ones.
6. Give a **Reason** (kept with the old and new prices) and click **Apply change**. To change the
   prices on a later day, give **Starts on** and click **Set change**: today's prices stay until
   then, and the change is worked out from the prices on that day.

If the prices have moved since your preview, nothing is changed: RL One says so and shows a new
preview. Look at **Changes** before you apply it. After "Couldn't reach the server" your
change may already have gone on; pressing **Apply change** again can't put it on twice.

## Looking back

- **Changes**: each change with when, the day it **Starts on**, supplier, the change, which grades (**Grades
  containing**) and how many, reason and who.
  **Show** lists its grades. A change still waiting has **Cancel** instead. One that could not be
  made on its day says why under **Starts on**: cancel it and make it again.
- **Price history**: every replacement of a supplier price's bands, by hand on Board grades or by
  a change here, with before and after, reason and who. **Show all** to see more.

## Good to know

- Nothing on an item changes: items carry no supplier purchase price.
- To raise the prices quotes use, update the supplier's [price book](update-board-prices.md) or
  record a supplier increase on Sales → Price increases.

## Coming from the old system

Replaces Supplier Prices - Global Change (`PCKs010`), which kept no old values. Its "Recalc Sell
Price", "Raise Spec Version" and "Set as Unapproved" options have no counterpart.

## Related

- [Board grades and supplier prices](board-grades.md)
- [Board price books](board-price-books.md)
