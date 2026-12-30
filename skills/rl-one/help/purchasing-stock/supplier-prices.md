---
title: Supplier prices
summary: A supplier's board prices by grade and area band, and its prices for bought-in products.
screens: ["/suppliers/$code"]
roles: [purchasing, manager, admin, estimating, accounts]
---

# Supplier prices

What a supplier charges is a cost, so these tabs show only to people with `costs.view`.

## Where

A supplier's page → **Board prices** or **Product prices** tab.

A US dollar supplier's prices show in both currencies, and can be typed in either ([both currencies](../sales/orders-in-us-dollars.md#us-and-canadian-dollars-side-by-side)).

## Board prices

Grades this supplier sells, with area price bands: **Grade**, **Supplier ref**, **Currency**,
**Contract**, **Transport**, the price per MSF in a column for each band of ft² (for example
**0–1,000 ft²**), and **Status**. **Add grade price** and **Edit**
add or change a grade's bands; they need `rates.edit` (Quoting, Manager, Admin), since quotes
are priced from them.

Board POs take the price for the order's area from these bands by default, on [Board to
order](board-to-order.md), [Board inventory](reorder-stock-sheets.md) and when a board line is
added by hand. Price books across all suppliers are on Setup › Board and styles › **Board
prices**.

## Product prices

Bought-in products this supplier sells, and what it charges.

The list shows each **Part** and **Description** with its **Supplier ref**, **Pack size**,
**Price** and when it was **Updated**.

1. Click **Add price**.
2. Choose the product, then the price, **Per** (the unit), **Pack size** and **Supplier ref**.
3. Click **Save price**. Use the row's menu to **Edit** or **Delete** it.

A new stocked-product PO line takes the price, unit, pack size and supplier ref on file for any
field you leave blank (the price only when its unit matches the line's). Changing the quantity
never resets the price. With no price on file the line starts at 0.00.

## Related

- [Suppliers](suppliers.md)
- [Raise a purchase order](raise-a-purchase-order.md)
- [Quoting area](../estimating/README.md) for board price books
