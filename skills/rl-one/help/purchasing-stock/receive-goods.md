---
title: Receive goods against a purchase order
summary: Book what arrived on a PO, including part deliveries, closing a line short, over-deliveries, damage and rolls.
screens: ["/purchasing/$poNo"]
roles: [purchasing, manager, admin]
---

# Receive goods against a purchase order

When a delivery or collection arrives, book it against its PO. RL One makes a goods received
note (GRN) and puts stocked lines into stock: board as one total of sheets, other stock on
pallets.

## Where

The PO's page → **Receive goods** (shown while lines are still to come). Needs
`purchasing.edit` (Purchasing / Stores, Manager, Admin). For one delivery note covering several
POs, use [Receive by supplier](receive-by-supplier.md).

## Steps

1. Click **Receive goods**.
2. Type the **Supplier advice note** (the delivery note number) and **Received on** (today by
   default; a date still to come is refused).
3. For each line that arrived, type the quantity received. Leave lines that didn't come blank.
4. Tick **Close** on a line that came in short and will get no more. If nothing came on it, close
   it with **Complete** in the line's menu on the PO instead: a receipt can't close it.
5. If some of it is damaged, type the damaged quantity and what was wrong.
6. Click **Book receipt**. A message shows the new GRN number, with **Match invoice** if you match
   supplier invoices, otherwise **Open receipt**.

## Part deliveries and second collections

Book only what arrived. The line stays **Part received** and the rest is still expected; book
the next delivery or collection as another receipt later. Tick **Close** only when no more is
coming.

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

## Board

Board is received as one number of sheets per line, with no pallets or location. The sheets keep
the PO they came in on, so a size on two POs is one total in stock with the sheets per PO
underneath, and [Trace a board PO](trace-a-board-po.md) finds every job that used them.

## Rolls

For a roll line, type each roll's weight in pounds, separated by spaces (for example `1480
1470`). Each roll becomes its own pallet. Whole rolls can go over the tolerance once you
confirm; the extra weight is flagged to ask for credit.

## Receiving against a complete line

Tick **Show complete lines, to receive against one again**. You'll be asked to confirm
(**Receive anyway**); the line stays complete. What you have typed on the other lines stays.

## Good to know

- If somebody else receives, completes or cancels a line while you are typing, what you typed
  stays. A cancelled line says **Cancelled by somebody else**: clear its quantity to book the
  rest.
- Board bought for a job is held (allocated) for that job; stock sheets and bought-in products
  go to free stock (or held for their order or kit).
- Outwork received back completes the job's step.
- Every follow-up raised shows on the PO, the GRN and [Supplier follow-ups](supplier-follow-ups.md).
- Booked the wrong thing? [Cancel the receipt](cancel-a-goods-receipt.md).
- Stock is costed in CAD at the PO's **Exchange rate**. A US$ PO with no rate takes the Bank of
  Canada's latest daily rate (at most a week old) when goods are booked in, and keeps it. A PO
  in any other currency, or a US$ one when no recent bank rate is saved, is refused until you
  enter the rate on the PO (**Edit** on the PO's page).

## Coming from the old system

Replaces Receive Orders (`PCKt006`, `PCKt006a`). The old system accepted any quantity with no
warning and didn't record damage; RL One holds to the tolerance and raises follow-ups.

## Related

- [Goods received](goods-received.md)
- [Collection schedule](collection-schedule.md)
