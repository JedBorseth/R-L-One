---
title: Empty pallets
summary: The pallet sizes items are packed on, and RL's stock of empty pallets: count them, add reused ones, take off broken ones, and order more.
screens: ["/stock/empty-pallets"]
roles: [purchasing, production, manager, admin]
---

# Empty pallets

The physical pallets finished goods are built on (40 x 48, 40 x 72, and so on), not finished boxes
on pallets (those are on [Finished stock](finished-stock.md)). Each pallet size is listed once. A
**stocked** size has a count of empty pallets that goes down by itself when finished goods are
booked onto pallets, and a minimum it is ordered back up to.

## Where

Inventory → **Empty pallets**. Seeing it needs `stock.view`. Typing a count, **Add reused** and
**Take off** need `stock.adjust`; adding or changing a size needs `stock.edit`; raising a pallet PO
needs `purchasing.edit`. The cost per pallet shows only with `costs.view`.

## What the list shows

| Column | Meaning |
| --- | --- |
| Size, Code | The size, and the code items show. **Retired** sizes show only with **Include retired sizes**. |
| On hand | The empty pallets in stock. Type over it to correct the count. "Not stocked" for sizes RL doesn't keep (Any, Own, CHEP, custom). |
| On order | Outstanding on open purchase orders. |
| Minimum | The least to keep, counting what is on order. |
| Jobs need | Pallets open jobs will still use: each job's quantity not yet booked to stock over its item's pallet quantity, rounded up (1 when the item has no pallet quantity). |
| Jobs | How many open jobs those are. |
| Last count, Counted, Counted by | The last count typed: old → new amount, the date and who typed it. |
| Supplier, Cost | Who the size is bought from and the cost per pallet on file. |
| Usual order | How many are bought at once. |
| Items | Items packed on this size. |
| Status | **Below minimum**, **Short for jobs** (on hand plus on order is less than open jobs need), or **OK**. |

Some columns are left out on a narrow screen; the note under the table brings them back.

## Count pallets

Click the **On hand** box of a size, type what you counted and press Enter (or click away). It
saves at once and **Last count** shows the old and new amounts, the date and your name. The
**History** button on the row lists every change to that size: counts, pallets used by bookings,
reused pallets, pallets taken off and POs received, each with who, when, and the amount before
and after.

If pallets were booked or counted by someone else while you were typing, RL One refuses the count
and shows what is on hand now: check it and type the count again.

## Pallets used by bookings

Booking finished goods to stock onto pallets (Book to stock on a job, the tablet, or assembling
kits) takes one empty pallet of the pallet's size off for each pallet booked: the size picked on
the booking, else the item's pallet size. Sizes that are not stocked are left alone. Reversing the
booking puts the pallets back. A count never goes below 0 this way: if the count was low, the
next count puts it right.

## Add reused pallets

Pallets that board or other deliveries arrive on and are kept: click **Add reused**, pick the
size, type how many and, if you like, a note (the delivery). They are added at no cost and need no
PO. Board itself is still received by sheets in [Receive goods](receive-goods.md).

## Pallets collected at a delivery

Empty pallets a customer hands back, counted by the driver at the door or by the office on
[Record delivery](../despatch-finance/record-delivery-from-the-office.md), are added by themselves
at no cost: don't add them again here. The **History** of the size shows "Collected on BOL …".
Accounts sees them too, to credit the customer: [Customer
pallets](../despatch-finance/customer-pallets.md).

## Take pallets off

Broken pallets, or pallets used for anything but finished goods: click **Take off**, pick the size,
type how many and pick or type the reason (Broken, Used in the warehouse, ...). You can't take
off more than are on hand.

## Add or change a size

1. Click **New size**, or the pencil on a size's row.
2. Type the **Size** as width x length in inches, e.g. 40 x 48. The **Code** items show fills in
   from it; you can change it before saving. A size already on the list (the same numbers, spaces
   aside) is refused.
3. Tick **Stocked** if RL keeps its own stock of it. Leave it unticked for Any, Own, CHEP and
   custom sizes.
4. For a stocked size, pick the **Supplier** and type the **Cost per pallet**, the **Minimum** and
   the **Usual order**. The weight of an empty pallet, in pounds, is used on bills of lading.
5. Click **Add size** or **Save**. The new size can be picked as an item's pallet straight away.

To retire a size, untick **In use**. Items that have it keep it, but it can no longer be picked.
A stocked size can only stop being stocked, or be retired, once nothing is on hand or on order.

## Pallets to order

Under the list, and as the **Empty pallets** tab of Purchasing → [To order](to-order.md),
**Pallets to order** lists the stocked sizes short for open jobs or below their minimum, by
supplier. **Why** says which, and **Jobs** names the jobs with their pallets and due dates (rest
the mouse on it for all of them). The amount proposed brings the size up to what open jobs need
plus its minimum, less what is on hand and on order, and is at least the usual order. Untick a
size or change an amount (and the cost, blank for the cost on file), pick a **Due** date if you
like, then **Raise pallet PO**: one sundry PO to that supplier, which opens. Receiving it in
[Receive goods](receive-goods.md) adds the pallets to stock. Sizes with no supplier are listed
under **No supplier on file**: **Set suppliers on Empty pallets** opens the sizes, to set it first.

## Good to know

- Each stocked size is a stock part (PALLET and the size, e.g. PALLET 40 X 48), so its stock also
  shows under the **Other** tab of [Stock](stock.md), in the stock audit and in the valuation.
- The old system kept each size under two codes (e.g. "4048" and "40 x 48"). RL One keeps one per
  size; items that used either code now have the one kept.
- CHEP and customer-owned pallets are not counted yet.
- Pallets ordered for one job (custom sizes) are not handled here yet.

## Coming from the old system

New in RL One: the old system had only a list of pallet types (Maintain Pallet Types) and kept no
stock of empty pallets; pallets were bought on a sundry PO typed by hand.

## Related

- [Customer pallets](../despatch-finance/customer-pallets.md)
- [Finished stock](finished-stock.md)
- [Receive goods](receive-goods.md)
- [Code tables](../general/code-tables.md)
