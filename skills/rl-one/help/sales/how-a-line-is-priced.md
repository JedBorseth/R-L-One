---
title: How an order line is priced
summary: Where an order line's proposed price comes from (quoted break, customer price list, typed), the minimum order value, and the last order with the increases since.
screens: ["/orders/new", "/orders/$orderNo"]
roles: [sales, estimating, accounts, manager, admin]
---

# How an order line is priced

When you type a line's quantity, RL One proposes a price and says where it came from. The same
rule prices a line everywhere: order entry, adding lines, an amendment that re-prices, and a
customer request turned into an order.

## The rule

A price you type on the line always wins. Otherwise:

1. **Quoted break**: if the item was quoted for **exactly** this quantity, that break's price
   ("Quoted break of 1,000"). The quantity is everything the order takes of the item.
2. **Customer price list**: else the price list set for the customer and the part, at the band the
   quantity falls in. If the order's delivery address has its own (deliver-to) list with a band
   at or below the quantity, that list is used first ("ZZ Warehouse price list, from 500").
3. **The nearest price**: else, between two quoted breaks, the break below ("The price for 500, the
   break below"). At ten times that break or more it says **far fewer than this: check the price**. Below the first break, the first break's price, with **Below the first break of
   240: check the price** under it: a short run usually costs more each, so check before you save.
   An item with no quantity break takes what its first order paid, and says so.
4. **Nothing**: only when the item has no price at all. The line says "This item has no price on
   file: type one".

The price follows the quantity as you change it, until you type a price of your own.

A break or price-list band of **$0** counts as no price: it is never proposed or offered, so a
price nobody filled in is not billed as free. To sell at $0 (a free sample), type 0.

The line's options list the other prices on file as buttons ("Use quoted break of 500: $…"). If you
typed over the proposed price, **Back to $…** puts it back, and so
does clearing the price box.

## Good to know

- **Dates**: breaks and bands are read as they stood on the **order date**, so an order
  dated before a price increase starts at the old price. What is still to ship on its effective date
  then goes up to the new one ([Open orders](run-a-customer-price-increase.md#open-orders)). When a
  line's due date is on or after that day, the line says so: "Bills $… if it ships on or after …".
- **Releases**: the price is the one for the whole quantity. Call-offs and part shipments don't
  change it.
- **Split deliveries**: lines for the same item on one order share a price break, so 600 to one depot
  and 400 to another are both priced as 1,000 ("Quoted break of 1,000 · 1,000 of the item on this
  order"). A line keeps its own quantity's price when that is cheaper. When you [amend](amend-an-order-line.md), [cancel](cancel-an-order-line.md) or
  [add](add-lines-to-an-order.md) a line, RL One shows the other lines whose price changes and asks
  whether to re-price them.
- **Increase on the line**: when the price carries an increase, the note says "includes …, was
  $…". Staff with `prices.edit` can **Roll back to $…** on this order
  ([Roll an order back to the old price](roll-back-a-price-increase.md)).
- **Units**: an item may be priced each, per 100, per 1,000 or for the lot. The **Price** box says
  which ("Price per 1,000"). Breaks and price lists hold a price per piece and are converted. For a price agreed per
  1,000 ft², type what it comes to per piece or per 1,000: $50 per 1,000 ft² of a 32 ft² sheet is
  $1.60 each, $1,600.00 per 1,000.
- **Decimals**: a price each is to 3 decimals ($1.500); a price per 1,000 or for the lot shows
  dollars and cents. An order made from a quote with a minimum order can show a fourth decimal: it is
  billed at exactly the price quoted.
- **Typed prices** are kept to 3 decimals; more are rounded as you type. They are the line's alone. "Typed price: the price list is not changed."
- **First order**: the item's first order starts the customer's price list at its price (unless that
  is $0), marked as the first order's. It is what one order paid, not an agreed price, so orders keep
  taking the quantity breaks; **Use first order's price** offers it. Save it on
  [Customer prices](change-customer-prices.md) to make it the agreed price.
- **Below cost**: a line that sells for less than it costs says "Below what it costs to make this
  many: check the price" (with `costs.view`). It can still be entered.
- **Changing a saved line's price** needs `orders.edit`, as entering it does: re-price it from
  file or type another ([Amend an order line](amend-an-order-line.md)).
- **Minimum order value**: a line worth less than the minimum for its quantity break (with the
  order's other lines for the item) shows "$x is
  below the $y minimum order value at 1,000". Tick **Take the line below the minimum** to enter
  it anyway; the line keeps who accepted it.
- **Last order**: on a repeat, a note shows the customer's last order of the item, its quantity
  and price, and every customer increase since ("Increases since: …"). **Use $…** puts that
  price, raised by any increases since, on the line as a typed price. It is an offer, never the
  proposed price.
- Without `prices.view`, the last-order note shows the order and quantity only.
- Changing an order's delivery address later doesn't re-price its lines.
- **US dollars**: for a customer on US dollars the price is in US dollars, at the order's
  US$ selling divisor ([Orders in US dollars](orders-in-us-dollars.md)).

## Typed prices

An open line whose price nothing on file gives is marked **Price typed** on the order, so
somebody can check it. A typed price that equals the quoted break or the price list isn't marked.
To go through them all, filter the order book by **Price check** → **Price typed**
([Sales orders](sales-orders.md)). The mark goes when the line is re-priced from file.

## Below the quoted price

Type a price below the one on file (the quoted break or price list) and the line asks **Why the price
is below $…**. Say why: the order can't be saved without it. Another price already on file for the item,
such as a bigger quantity's, needs no reason.

- The order lists it under **Prices below the quoted ones**, with the reason, who and when.
- The people who approve quotes are told on their bell.
- Under the **Minimum margin** for quotes ([Quoting rates](../estimating/quoting-rates.md)), one of
  them has to approve it. The order is saved, but the line stays at the price on file and the order
  says **price cut awaiting approval**. The approver opens the order and clicks **Approve price** or
  **Refuse**, and you are told. Don't promise the customer the lower price before that. An item with no cost on file waits too.
- Typing another price on the line takes back the one waiting.

An order made by [converting a quote](../estimating/convert-a-quote.md) is at the quoted price, so
nothing is asked.

## Coming from the old system

The old system gave a line a price with no sign of where it came from, and could write a typed price
back into the customer's prices. RL One shows the source and never changes the price list from
an order ([departures](../../../../docs/departures.md), "A line's price stays on the
line", "Minimum order value per quantity break").

## Related

- [Enter a sales order](enter-a-sales-order.md)
- [Customer prices](customer-prices.md)
- [Set prices for a delivery address](deliver-to-prices.md)
- [Orders in US dollars](orders-in-us-dollars.md)
