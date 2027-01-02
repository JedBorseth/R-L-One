---
title: Receive goods against a purchase order
summary: Book what arrived on a PO, including part deliveries, closing a line short, over-deliveries, damage, splitting a line over pallets, and rolls.
screens: ["/purchasing/$poNo"]
roles: [purchasing, orderdesk, manager, admin]
words: [receive board, receive goods, receiving, goods in, book board in]
---

# Receive goods against a purchase order

When a delivery or collection arrives, book it against its PO. RL One makes a goods received
note (GRN) and puts stocked lines into stock: board as one total of sheets, other stock on
pallets, split over as many pallets as it came on.

## Where

The PO's page → **Receive goods** (shown while a line is still to come or complete; not on a
cancelled PO). Needs `goods.receive` (Purchasing, Warehouse / Shipping, Manager, Admin). Order desk
has the button only on a PO that delivers to the customer
([below](#goods-the-supplier-sent-straight-to-the-customer)). For one delivery note covering several POs, use [Receive by supplier](receive-by-supplier.md).

## Steps

1. Click **Receive goods**.
2. Type the **Supplier advice note** (the delivery note number) and **Received on** (today by
   default; a date still to come is refused). **Put in** is the location the pallets go to: it
   starts on your own default, else the main one. It isn't asked for board, which has no location.
   Scanning a location's label picks it, whichever box the cursor is in.
   Pallets that end up in different places are [moved](finished-stock.md#move-a-pallet) afterwards.
3. For each line that arrived, type the quantity received. Every line starts blank; leave the
   ones that didn't come that way. If the whole order came, press **Receive all**: it fills in
   what is outstanding on every line, to check and change. Rolls are always typed by weight.
   Under each item the form says what it is for (job, order line, customer, and the item the
   board is for), how much was ordered and when it is due, so two lines for the same board can be told apart.
4. Tick **Close** on a line that came in short and will get no more. If nothing came on it, close
   it with **Complete** in the line's menu on the PO instead: a receipt can't close it.
5. If some of it is damaged, type the damaged quantity and what was wrong.
6. If board came as another size or grade than was ordered, write what came in **Wrong size or
   grade?** under its line ([Not what was ordered](#board-that-is-not-what-was-ordered)).
7. Under a stocked line RL One says how it goes in, for example "Goes in as 3 pallets of 300 and 1 of
   100", from the item's pallet quantity. If it came differently, click **Change pallets** and type
   the breakdown ([Pallets](#pallets) below).
8. On board bought for a job, tick **Issue the board to its job now** if it goes straight to the job
   (needs `production.book` or `stock.edit`). The tick stays as you left it for the next PO on this
   computer. Damaged board and board that isn't what was ordered is not issued.
9. Click **Book receipt**. A message shows the new GRN number, with **Match invoice** if you match
   supplier invoices, otherwise **Open receipt**. To label the pallets or stacks of board, open the receipt
   and press **Load tags** ([Goods received](goods-received.md#load-tags)).

## Part deliveries and second collections

Book only what arrived. The line stays **Part received** and the rest is still expected; book
the next delivery or collection as another receipt later. Tick **Close** only when no more is
coming.

## Goods the supplier sent straight to the customer

On a PO that delivers to the customer, **Delivered straight to the customer** starts ticked. Type
what the customer was sent and click **Book receipt**: the lines close and the supplier's invoice
has a receipt to match, but nothing goes into stock and no pallets are asked for. Untick it if the
goods came here after all.

Order desk can record this too (`purchasing.edit`), and
[cancel it](cancel-a-goods-receipt.md#goods-delivered-straight-to-the-customer) with a reason. Without
`goods.receive` the tick can't come off: goods that came here are booked, and their receipts
cancelled, by someone who receives goods.

The receipt says **Delivered to: Straight to the customer**. See
[Ship direct from the supplier](../despatch-finance/ship-direct-from-supplier.md).

## Over and short

- Up to the supplier's shipping tolerance (default 10%) over the ordered quantity can be
  received. Over the outstanding quantity the dialog warns and asks again: click **Receive the
  extra**. The line is flagged to ask the supplier for credit.
- More than the tolerance over is refused: the line says how much more can be received.
- Closing a line more than the tolerance short flags it to ask the supplier to send the rest.

## Damage

The damaged quantity stays in the received quantity and in stock, and the line is flagged to
ask the supplier for credit. To write the damaged goods off, [adjust stock](adjust-stock.md), or
[return them to the supplier](return-goods-to-supplier.md).

To keep a photo of it, open the GRN and press **Photos of the damage** above its lines (or its
**Documents** tab), then **Take photo** on a phone or tablet, or **Upload files**. Anyone who can
open purchasing sees it there.

## Pallets

A stocked line that is not board or rolls (bought-in products, back-to-back lines, stocked parts on a
sundry PO) is split over pallets by the item's **pallet quantity**, once it has a quantity to receive.
An item with no pallet quantity goes in as one pallet, and so does a line that would make more than
200. **Change pallets** (**Split into pallets** when the item has no pallet quantity) opens the
breakdown.

- Each line of the breakdown is so many pallets at so many each: 2 pallets of 100 and 1 of 50
  for 250. **Add line** adds one for what is left; the **×** removes a line.
- The total must match the quantity received, or the receipt is not booked. If you change the
  quantity received afterwards, change the breakdown to match.
- **Refill full pallets** goes back to the item's own pallet quantity (**One pallet** when it has
  none).
- Each pallet goes into stock at the PO price. They are listed in the receipt's **Pallets**
  column ([Goods received](goods-received.md)) and on [Finished stock](finished-stock.md).
- A finished-goods pallet can still be split after it is in stock (**Split** on
  [Finished stock](finished-stock.md)); other stocked parts cannot, so split them here.
- No stock location is asked for at goods in.

## Board

Board is received as one number of sheets per line, with no pallets or location. The sheets keep
the PO they came in on, so a size on two POs is one total in stock with the sheets per PO
underneath, and [Trace a board PO](trace-a-board-po.md) finds every job that used them. A
board line for a customer's item shows **Load tag 70158-Z1014A**, the PO number as the
supplier's tag gives it ([Item codes on board POs](board-po-item-codes.md)).

Board bought for a job waits on the job as **to issue** until somebody issues it, or it is issued as
it is received with **Issue the board to its job now**. If the receipt books but the issue doesn't, a
message says why: [issue it](../production/issue-board.md) from the job. To cancel a receipt whose
board was issued, put the board back first.

## Board that is not what was ordered

Board that came as another size or grade is still booked in, so the delivery and the supplier's
invoice have a receipt. Write what came (for example "Came 36 x 46, ordered 38 x 46") in the box
under the line. It applies to every sheet you receive on that line now: when only part of the
delivery is wrong, book the two parts as two receipts.

Those sheets are **set aside**. They don't count for the job, aren't offered by **Issue material**
or as stock sheets, and the job goes back on [Board to order](board-to-order.md) saying what came.
The line is flagged to ask the supplier for credit. Then one of these:

- The job can be made from them: someone who buys or decides board (`purchasing.edit` or
  `purchasing.decide`) presses **Accept board**, on the job or beside the follow-up. They count as the
  board that was ordered from then on.
- It can't: [return them](return-goods-to-supplier.md), and order the board again.

## Rolls

For a roll line, type each roll's weight in pounds, separated by spaces (for example `1480
1470`). Each roll becomes its own pallet. Whole rolls can go over the tolerance once you
confirm; the extra weight is flagged to ask for credit.

## A customer's own sheets

Sheets a customer sends in for us to work on have no PO. Receive them on the job:

1. Open the job. **Customer's sheets** shows on a labour-only job: one whose item names no board of
   ours, isn't bought in and isn't a kit.
2. Press **Receive sheets** (needs `goods.receive`: Purchasing, Warehouse / Shipping, Manager,
   Admin).
3. Type the **Sheets**, the day **Received** (not after today) and, if you like, what they are, the
   customer's slip and a location code.
4. Press **Receive sheets**.

They stay the customer's: nothing goes into stock and the job costs nothing more. Each delivery is
its own line, with the total above; the × takes off one entered by mistake.

## Dies and print plates

A tooling PO's die or plate line asks for the **Die number** (or plate number) marked on it, the
**Shelf location**, whether it **Matches the CAD** (or artwork), **Yes** or **No**, and its
**Condition** (Good to start). A note and **Add photo** are optional, for what doesn't match. A
repair asks only for the check and the condition. What is marked **(needed)** must be filled in; the form
lists all that is missing at once. One that doesn't match is still received and
flagged as needing repair. See
[Order dies and plates](tooling-to-order.md#receive-it).

## Receiving against a complete line

Tick **Show complete lines, to receive against one again**. You'll be asked to confirm
(**Receive anyway**); the line stays complete. What you have typed on the other lines stays. On
a PO with every line complete the button is still there and the complete lines show without
the tick. The supplier's tolerance over the ordered quantity still applies.

## Good to know

- If somebody else receives, completes or cancels a line while you are typing, what you typed
  stays. A cancelled line says **Cancelled by somebody else**: clear its quantity to book the
  rest.
- Board bought for a job is held (allocated) for that job; stock sheets and bought-in products
  go to free stock (or held for their order or kit).
- Outwork received back completes the job's step.
- A line priced for the **lot** is worth its one price once it is complete, however many came:
  900 of 1,000 at $500 the lot, closed short, are $500 received, and the supplier's $500 bill
  matches. While the line is open, each receipt carries its share.
- Every follow-up raised shows on the PO, the GRN and [Supplier follow-ups](supplier-follow-ups.md).
- Booked the wrong thing? [Cancel the receipt](cancel-a-goods-receipt.md).
- Stock is costed in CAD at the PO's **Exchange rate**. A US$ PO with no rate takes the Bank of
  Canada's latest daily rate (at most a week old) when goods are booked in, and keeps it. A PO
  in any other currency, or a US$ one when no recent bank rate is saved, is refused until you
  enter the rate on the PO (**Edit** on the PO's page).

## Coming from the old system

Replaces Receive Orders (`PCKt006`, `PCKt006a`). The old system accepted any quantity with no
warning and didn't record damage; RL One holds to the tolerance and raises follow-ups. The old
form's four **Qty Of Pallets** groups are the pallet breakdown, with as many lines as you need.

## Related

- [Goods received](goods-received.md)
- [Collection schedule](collection-schedule.md)
