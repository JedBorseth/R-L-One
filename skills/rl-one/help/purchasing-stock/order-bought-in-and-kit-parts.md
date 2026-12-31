---
title: Order bought-in order lines and kit parts
summary: Raise POs for sales order lines of bought-in products, and for bought-in parts that kit jobs are short of.
screens: ["/board-to-order"]
roles: [purchasing, manager, admin]
---

# Order bought-in order lines and kit parts

Two panels below the board on Board to order list other things waiting to be bought. Each
hides while there is nothing to order.

## Where

Purchasing → **To order** → **Board** ([Board to order](board-to-order.md)), scroll down. Opening
the page needs `costs.view`; raising needs `purchasing.edit`.

## Bought-in order lines

Order lines for products bought from a supplier, less what is already on order or shipped.

Each line shows the product, the order and customer it is for, **Ships** (straight to the
customer, when the supplier delivers there), what the order needs, what is on order and free in
stock, when the order is due, and the **Price on file**. Under
**Price** it shows what the item's quote counted on it costing ("Quoted on"), to check a supplier's
price against (staff who see costs).

1. Each line starts with the cheapest supplier that has a price on file for the item, and that
   price. Cheapest is for the quantity to order, in Canadian dollars: $900 a thousand is less than
   $1.25 each, and a US$ price counts at today's exchange rate. "No supplier price on file for
   this item" means you must choose one and type a price.
2. Check **Supplier**, **Quantity**, **Price** and **Due** for each line you want.
3. Tick them and click **Order bought-in lines**. One back-to-back PO is raised per supplier and
   order; the numbers show under **Raised:**.

What arrives goes to stock for the order.

## Bought-in parts for kits

Kit components that are bought rather than made, less what is in stock or on order for the kit.
**Buying terms** shows the part's minimum order, overs and set-up charge, where it has them.

1. Check **Supplier**, **Quantity**, price and **Due**. The price follows the quantity (set-up
   spread over it) unless you type one. It is in the supplier's currency: the cost and set-up
   on the kit are Canadian dollars, converted for a US$ supplier.
2. Tick the lines and click **Order kit parts**.

What arrives is held for the kit.

## Related

- [Order board for jobs](board-to-order.md)
- [Back-to-back order](back-to-back-order.md)
- [Supplier prices](supplier-prices.md)
