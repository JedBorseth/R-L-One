---
title: Receive a delivery by supplier
summary: Book one supplier delivery note against lines of several POs at once.
screens: ["/goods-in/by-supplier"]
roles: [purchasing, manager, admin]
---

# Receive a delivery by supplier

A supplier's delivery note often covers lines of several POs. Receive by supplier lists
everything that supplier still has to deliver, across all its POs, so you can book the whole
note in one go.

## Where

Purchasing → Goods received → **Receive by supplier**. Needs `goods.receive`
(Purchasing, Warehouse / Shipping, Manager, Admin). Anyone else sees at the top who receives
goods, and can [ask them](../general/ask-a-colleague.md) from the purchase order.

## Steps

1. Choose the **Supplier** by name. Optionally narrow by **Due from** / **Due to**; a
   line you have typed on stays on the list.
2. The **Lines due** list shows each open line with its PO, product, the customer, sales order,
   customer PO and job it is for, and what is ordered, received and outstanding. The **Job** always
   shows, on a tablet too, when some of it is board for jobs; where there is no room for it as
   well, **Due** is left out (**Show them** under the list brings it back).
3. Type the **Delivery note no.** and **Received on** date (not one still to come).
4. If all of it came, press **Receive all**: it fills in what is outstanding on every line shown that
   is still blank. Change the ones that came differently. Rolls and dies or plates are left blank:
   receive them on their own PO. Otherwise type the quantity received on each line that came; tick **Close** on a line that came in
   short and will get no more. A line nothing came on is closed on its PO, with **Complete** in
   the line's menu.
5. **Pallets** says how a stocked line goes in, from the item's pallet quantity ("2 pallets of 100
   and 1 of 50"). If it came differently, click it, type the pallets and press **Use these
   pallets**.
6. **Put in** is the location the pallets go to; it starts on the main one. Scanning a
   location's label picks it too. One choice covers the
   whole delivery: move a pallet that goes somewhere else afterwards. Board in the delivery is kept
   by the sheet and stays at the main location, whatever is chosen here.
7. For board bought for jobs, tick **Issue the board to its job now** if it goes straight to them.
   One tick covers the whole delivery, and is remembered for the next one. It shows only to people who
   can issue material.
8. Click **Book delivery**. If a line is over what was ordered you are asked to confirm
   (**Receive the extra**).

## Good to know

- If somebody else closes a line you have typed on, it stays on the list marked **Closed by
  somebody else**. Clear its quantity to book the rest.
- RL One makes one GRN per PO, each carrying the delivery note number. The message lists them,
  with **Match invoice** if you match supplier invoices.
- If the delivery books but a job's board can't be issued, a message says which job: issue it from
  the job.
- The same tolerance rules as [Receive goods](receive-goods.md) apply: over the order is flagged
  for credit, beyond the supplier's tolerance it is refused.
- Damage and roll weights are entered on the PO's own **Receive goods** dialog.
- The pallets must add up to the quantity received. If you change the quantity after typing them,
  **Pallets** turns red and says to check them. An item with no pallet quantity goes in as one pallet
  unless you change it. Board goes in by the sheet, with no pallets.
- A collection trip's page links here for each of its suppliers.

## Coming from the old system

Replaces Receive Orders By Supplier (`PCKt025`, `PCKt029`), which booked one receipt across POs.

## Related

- [Receive goods against a PO](receive-goods.md)
- [Goods received](goods-received.md)
