---
title: Roll an order back to the old price
summary: Let one or several order lines keep the price from before a customer increase, as an exception, with a reason.
screens: ["/orders/$orderNo", "/orders/new", "/price-increases/$id"]
roles: [estimating, manager, admin]
---

# Roll an order back to the old price

After an increase takes effect, the odd order is agreed at the old price. Rolling a line back
puts it at its price before the increase, on that order only. The price list and other orders
keep the new prices.

Needs `prices.edit` (Order desk, Quoting, Manager, Admin).

## On an order already entered

1. Open the order (Sales → Sales orders → the order).
2. On the line's **…** menu, choose **Roll back price increase…**. It shows only on an open line
   that carries an increase.
3. The dialog shows the line's price now → the old price. Give a **Reason** ("Why this order
   keeps the old price").
4. Press **Roll back**.

## Several orders at once

1. Open the increase (Sales → Pricing → **Price increases** → the customer increase).
2. Under **Orders at the new prices**, tick the lines to roll back.
3. Press **Roll back (n)**, give the reason and confirm.

An order entered before the increase and not raised yet is under **Open orders to raise** instead: tick
it there and press **Keep the old price (n)**
([Open orders](run-a-customer-price-increase.md#open-orders)).

## While entering an order

When a line's proposed price carries an increase, the line shows **Roll back to $x**. Press it,
type **Why … is rolled back**, and enter the order. **Keep the increase** cancels the roll back.

## Good to know

- A line rolled back or kept at the old price ships at that price whatever the date.
- Who rolled it back, when, why and the price it replaced are kept on the line.
- Changing the line's price later (an amendment) clears the "rolled back" mark.
- The line must still be open: a shipped or cancelled line can't be rolled back.
- To change a customer's price for good, edit the price list instead
  ([Change a customer's prices](change-customer-prices.md)).

## Coming from the old system

The old system had no way back once a global price change ran. RL One keeps the old price on each
line so it can be put back as an exception
([departures](../../../../docs/departures.md), "Price increases apply by ship date").

## Related

- [Run a customer price increase](run-a-customer-price-increase.md)
- [A sales order](sales-order-record.md)
