---
title: Ship from the planning views
summary: The Ship button on each delivery on Trips, the delivery schedule table, the delivery board and its Trips tab: make (or confirm) the BOL in a dialog over the screen, with the lines going together ticked and quantities to change for a part load.
screens: ["/trips", "/trips/schedule", "/despatches/$despatchNo/print"]
roles: [purchasing, manager, admin]
---

# Ship from the planning views

Ship a delivery from the screen you plan it on, without opening the order or the Shipping
screen. Every delivery has a **Ship** button in the same place on each planning view, and the
shipping step opens over the screen you are on.

## Where

A **Ship** button on each delivery still to ship:

- **Trips** (the day board): on each line under **Planned, not shipped yet** on a trip card.
- **Delivery schedule**, **Table**: the **Ship** column, last on each row.
- **Delivery schedule**, **Board** and **Trips** tabs: under each card, beside **Print BOL**.

Needs `despatch.edit` (Order desk, Production / Planning, Warehouse / Shipping, Manager, Admin).
Staff who can't ship don't see the button.

## Steps

1. Click **Ship** on the delivery.
2. If other lines for the same customer and delivery address can ship too, RL One lists them
   with ticks: the line you clicked, plus those going with it, ticked to start with (lines
   planned on the same trip; on the board, also the same courier trip, or the same day with no
   trip). Tick or untick the others, then **Next: quantities**. With only the one line, this
   step is skipped.
3. The **Create BOL** form opens, as on Shipping: change the **Ship** quantity and **Pallets**
   for a part load, check the ship date and delivery terms, and click **Ship and invoice**. Or
   **Save as draft** to print a picking note first; its print page opens, and printing or
   **Back** returns to the screen you came from.
4. The new BOL opens in a panel over the screen. **Print BOL** prints it; printing's **Back**
   link (**Trips**, **Delivery schedule** or **Delivery board**) returns to the same screen,
   date and scroll position. Close the panel to carry on planning.

**A delivery already on a printed BOL** (a draft note, "BOL D7" on a board card): **Ship**
opens **Confirm D7** instead. Enter what was loaded, untick lines left behind, and click
**Ship and invoice**.

## Good to know

- One BOL is for one customer and one delivery address: lines going elsewhere are counted
  under the list ("go to another address") and ship on a BOL of their own.
- Lines already on another draft note show "On BOL D…" and can't be ticked: confirm that
  draft instead.
- A line on a trip that is still **Planned** goes on that trip as its last stop. A trip that
  has left (Out) can't take new stops: the BOL ships without a trip.
- A line with nothing in stock says so; it can ship once finished stock is on a pallet. A
  back-to-back line the supplier delivers direct can still ship.
- Shipped in full, a line leaves the planning views. On a trip card its BOL becomes a stop
  marked **Shipped**; a part load leaves the rest still planned.
- An account on stop can't ship, unless accounts have given a credit override.

## Coming from the old system

Like the trip "Desp" button of Despatch By Customer (`PCKt009`) and confirming a draft
despatch (`PCKt028`), from the planning screens themselves (Trello card 83).

## Related

- [Ship a trip's drops](despatch-a-trips-drops.md)
- [Draft BOLs](draft-despatch-notes.md)
- [Part shipments and over/under](part-shipments-and-over-under.md)
- [Print a BOL](print-a-bol.md)
