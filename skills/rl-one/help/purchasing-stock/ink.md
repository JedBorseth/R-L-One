---
title: Ink
summary: Every ink colour as stock: on hand, on order, used, what open jobs need, minimum, supplier and price.
screens: ["/stock/ink"]
roles: [purchasing, production, manager, admin]
---

# Ink

Each ink colour is a stocked part, with what is on hand, on order and used. There are two kinds:

- **Stock ink** is always kept, with a minimum: GCMI 90 Black, GCMI 74 Red, GCMI 25 Green,
  Reflex Blue and Grey to start with.
- **Customer ink** is ordered as needed for one customer's items, with no minimum.

Print plates' colours link to these inks (see [Dies and plates](../production/dies-and-plates.md)),
so every job knows which inks it needs.

## Where

Inventory → **Ink**. Seeing it needs `stock.view`; adding or changing an ink needs `stock.edit`.
Ink parts also show under the **Ink** tab of [Stock](stock.md).

## What the list shows

| Column | Meaning |
| --- | --- |
| Colour | The ink's name and its part number. |
| Type | Stock ink or Customer ink, with the customer. |
| On hand | Stock on pallets, in the ink's unit. |
| On order | Outstanding on open purchase orders. |
| Jobs waiting | Open jobs still to print with it (none booked against them yet), and what they usually take. |
| Minimum | Stock ink only. |
| Used (90 days) | Booked against jobs in the last 90 days. |
| Supplier, Price | The supplier and the price on file (price only with `costs.view`). |
| Plates | Plates with a colour linked to it. |
| Status | **To order for jobs** (not enough on hand or on order for its open jobs), **Below minimum**, **On order for jobs**, or **OK**. |

Columns at the end are left out on a narrow screen; the note under the table brings them back.

## Add or change an ink

1. Click **New ink**, or click an ink's row.
2. Enter the **Colour** as staff and suppliers name it, and pick the **Type**.
3. Customer ink: pick the **Customer** whose items print with it.
4. Pick the **Supplier**, and type the **Price per** unit and the supplier's code. The price is
   kept on file for that supplier and fills the ink PO.
5. **Stocked in**: pounds (LB) unless you buy it by the kilogram or litre. Every amount for the ink
   is in this unit. It can't be changed while the ink has stock or is on order.
6. **Used per job**: what a job usually takes. Leave it blank if you don't know; then any ink on
   hand counts as enough for a job.
7. **Order at least**: the least to buy at once, such as a pail.
8. Stock ink: the **Minimum** to keep (counting what is on order) and, if you want, a **Re-order
   at** level.
9. Click **Add ink** or **Save**. Untick **In use** for an ink you no longer buy.

A new ink's part number is INK and the colour unless you type one.

## Good to know

- Ink comes into stock when its PO is received in [Receive goods](receive-goods.md), like any part.
- Ink used is booked against the job (**Book ink used** on the job page or the tablet), so stock
  comes down and the job's cost includes it.
- Stock ink below its minimum is also on [Valuation and minimums](valuation-and-minimums.md).

## Coming from the old system

New in RL One: the old system bought ink on sundry POs and never stocked it.

## Related

- [Ink to order](ink-to-order.md)
- [Stock](stock.md)
