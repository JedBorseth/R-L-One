---
title: Price increases
summary: The list of supplier and customer price increases, and what one increase's page shows: its customers, impact, open orders to raise, orders at the new prices and letters.
screens: ["/price-increases", "/price-increases/$id"]
roles: [sales, estimating, accounts, manager, admin]
---

# Price increases

Where RL Packaging records a board supplier's increase and raises its own selling prices in
answer, customer by customer, from a date.

## Where

Sales → Pricing → **Price increases**. Needs `prices.view` (Sales / CSR, Order desk, Quoting,
Accounts, Manager, Admin). Starting, changing, approving and undoing increases needs `prices.edit`
(Order desk, Quoting, Manager, Admin).

## The list

| Column | What it is |
| --- | --- |
| Kind | Supplier (raises a board price book) or Customer (raises selling prices). |
| Name | Its name; click to open it. |
| Covers | The price book, or how many customers. |
| Effective | The date it applies from. |
| Increase | The (default) %. |
| Status | Draft, Applied or Recorded. |

A note above the list names each increase in effect that still has open orders at the old price.
**Search increases…** filters the list. With `prices.edit`, **Supplier increase** and **Customer
increase** start a new one.

## One increase

The header shows its kind and status: **Draft**; for a customer increase **Approved** (waiting for
its date) or **In effect**; for a supplier increase **Applied**; **Recorded** for a record-only one.
Under the name: when it was approved and by whom, and when it takes effect.

A **customer increase** page has:

- **Increase**: name, effective date, default %, notes, and **Already in the prices (record
  only)**.
- **Customers**: each customer it covers with its own % and a **Reason** whenever that differs
  from the default.
- **Items it raises**: any limits (style, products, item status, raised before, only items with
  stock, include prospects).
- **Impact**: the revenue increase a year on last year's sales (of the items it raises, when it is
  limited), against the board cost increase (with `costs.view`) and the net; and **Impact by
  customer** (sales over 12 months, revenue increase, items raised).
- **Open orders to raise** (once approved): order lines entered before the increase with goods still
  to ship, to raise to the new price or keep at the old one
  ([Open orders](run-a-customer-price-increase.md#open-orders)).
- **Orders at the new prices** (once approved): order lines priced at the increase, entered since or
  raised to it, to roll back any that keep the old price.

A **supplier increase** page shows its price book, %, effective date, whether it raises set-up
charges, which grades, rounding and note, with the grade prices before and after.

Buttons (with `prices.edit`): **Save draft**, **Discard**, **Delete** and **Approve increase** /
**Apply increase** / **Record increase** on a draft; **Undo** once applied. **Letters** prints the
customer letters ([Print price increase letters](price-increase-letters.md)).

## Good to know

- An approved customer increase takes effect on its date, by the day goods ship: what ships before it
  bills the old prices, what ships on or after it the new ones. Nothing has to run on the day.
- Undo puts every price back, open orders raised to it included, and is refused if any of them has changed since (a later
  increase, a price edit, or a new item version from a won quote).
- Record-only increases change no price and send no letter, but count when a reorder shows the
  increases since the last order.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Selling Prices - Global Change (`PCKm004`) and Material Prices - Global Change
(`PCKs005`). The old system changed prices the moment it ran and couldn't undo; RL One saves a
draft, shows the impact, takes effect on a date and can undo
([departures](../../../../docs/departures.md), "Price increases apply by ship date").

## Related

- [Run a customer price increase](run-a-customer-price-increase.md)
- [Record a supplier increase](record-a-supplier-increase.md)
- [Roll an order back to the old price](roll-back-a-price-increase.md)
