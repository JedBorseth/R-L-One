---
title: Enter a back-to-back order
summary: Sell bought-in items to a customer and order them from the supplier in one go.
screens: ["/purchasing"]
roles: [manager, admin]
---

# Enter a back-to-back order

The customer's sales order and the supplier's PO for the same items, entered together: each
item is sold on sales line n and bought on PO line n. Nothing is saved unless both are.

## Where

Purchasing → Purchase orders → **Back-to-back order**. Needs both `purchasing.edit` and
`orders.edit`, which by default only Manager and Admin hold together.

## Steps

1. **Customer code** and the **Customer's PO**.
2. **Supplier**, and **Supplier delivers to**: **Our works** or **No address (arranged with
   the supplier)**.
3. For each item: the item number, **Quantity**, selling price (blank = **On file**), the
   customer's due date, the supplier's delivery date, the supplier's price (blank = **On
   file**) and the supplier's part reference. **Add item** for more.
4. Optional **PO notes**.
5. Click **Enter order and PO**. A message names the new order and PO.

## Good to know

- Bought-in order lines entered on a normal sales order can be ordered later from
  [Board to order → Bought-in order lines](order-bought-in-and-kit-parts.md).
- Changing the sales line's quantity later offers to change the PO line too; you confirm it.
  A PO line with goods received, or on a printed PO, is not changed from the sales side.
- Outwork and back-to-back lines have **Send out** on the PO page.

## Coming from the old system

Replaces Back to Back Order (`PCKt018`).

## Related

- [Sales area](../sales/README.md)
- [A purchase order's page](purchase-order-page.md)
