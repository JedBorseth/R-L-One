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
`orders.edit`, which Order desk, Manager and Admin hold together.

## Steps

1. Pick the **Customer** by name or code, and type the **Customer's PO**.
2. **Delivery address**: where the customer's order goes. It starts on the customer's default
   delivery address, or **Account address** when there is none. The pin button beside it adds a
   **New address**.
3. **Supplier**, and **Supplier delivers to**: **Our works**, **Customer's delivery address**
   (the delivery address above), or **No address (arranged with the supplier)**.
   **Order date** starts on today; change it when the order was placed on another day. It
   goes on the sales order and the PO. A selling price left blank is the price on file on
   that date, so an order dated before a price increase takes the old price
   ([How a line is priced](../sales/how-a-line-is-priced.md)); the supplier's price on file
   is not dated.
4. On each line, pick the item: search by item number, the customer's reference or the
   description, as on [a new order](../sales/enter-a-sales-order.md). The line then shows what it is,
   its size and how many are in stock. Enter the **Quantity**, the customer's due date and, if it
   differs, the day the supplier must deliver. **Add item** for more.
   - **Sell price** blank takes the price on file, shown under the box with the line's value.
   - **Buy price** blank takes the supplier's price on file, shown under the box. When this
     supplier has none for the item, a note says so: type one, or the PO says $0.00.
   - The ✕ beside the item picks another. The customer can be changed once no line has an item.
5. Optional **PO notes**; **Add standard note** adds one kept on Setup →
   [Code tables](../general/code-tables.md) → Standard PO notes (shown only when there is a
   standard note with text; Admin and Manager add them).
6. Click **Enter order and PO**. A message names the new order and PO.

## Good to know

- With **Customer's delivery address**, the PO shows that address under **Deliver to** and
  prints it for the supplier (name and address; not the customer's phone number or contact),
  and the line can [ship direct from the supplier](../despatch-finance/ship-direct-from-supplier.md).
- If the order moves to another address after the PO was sent, saving it says that the supplier has
  the old one ([When a supplier delivers it](../sales/change-order-details.md#when-a-supplier-delivers-it)).
- A PO entered to our works can be switched later: **Edit** on the PO, **Deliver to**
  ([Change or cancel a purchase order](change-or-cancel-a-po.md)).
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
