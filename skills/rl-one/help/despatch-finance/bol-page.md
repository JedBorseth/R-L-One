---
title: A BOL's page
summary: One shipment: its delivery terms, invoice, freight, lines, proof of delivery and returns, and what you can still change.
screens: ["/despatches/$despatchNo"]
roles: [purchasing, manager, admin, sales, accounts, readonly]
---

# A BOL's page

Everything about one shipment, and the buttons to print, correct or cancel it.

## Where

Click a BOL number anywhere (BOLs, an invoice, an order). Needs `despatch.view`.

## What's on it

Under the header are the BOL's tabs: **Details** (below), **Documents**
([files](../general/files-on-records.md)), **Comments** and **History** (who changed what). A tab
with something in it is tinted and shows how many; see
[A record's tabs](../general/record-tabs.md). On **Details**:

- **BOL**: customer, ship date, Delivery (method and carrier), Delivery window, Freight
  terms, Call ahead, what a carrier's BOL carries when it was filled in (PRO number, Bill freight
  to, Freight class, Declared value), the orders' Special instructions, Deliver to, **Trip** (the delivery trip it is a stop on, which opens that
  day's trip board on the trip, or "Not on a trip"), Invoice (with its status), Invoice total,
  Freight, Lines, Total quantity, Pallets, Gross weight, Net weight, Volume, Narrative, **Driver only (not printed)**
  (the note only the driver sees), **Before it shipped** (Customer told, Invoice sent, when
  [the customer asks for it](despatch-order-lines.md#notify-first-and-invoice-before-shipping)), BOL (Standard or Blind) and Created.
- **Proof of delivery**: the signed receipt or scan, or "Missing". For a delivery our driver
  confirmed, **Emailed to the customer** lists each proof of delivery email (Automatic or Sent
  by hand) and each that didn't go out, with why ("Proof of delivery not emailed: no email
  address"). A load that came back shows **Not delivered**, why, and the date and trip it is going again on
  or that it waits for one ([Not delivered](not-delivered.md)). Also how many of a short line
  arrived and the empty pallets collected. **Earlier records** lists the
  attempts and records before the one that stands.
- **Lines**: Customer PO, Order / line, Job, Item, Description, **Delivery ref**
  (the line's delivery reference), Quantity, **Shipped before** (what earlier BOLs shipped of the
  line), **To follow** (what was still to ship once this one went), Closed line (Yes when it
  shipped the line in full), Pallets (the stock pallets it came off) and **On the pallets** (how it
  sits on them: "3 × 3,200, 1 × 3,204"). The job opens the job, and the item opens the item at
  the version shipped (a stock part opens its stock page).
- **Returns**: goods the customer sent back against this BOL.
- **Complaints**: what the customer [complained about](../sales/complaints.md) on this BOL, when they have.

Above the tabs, when they apply:

- **What went wrong**: a delivery that was short, damaged or refused, until someone
  [deals with it](deliveries-with-a-problem.md).
- **The supplier delivers these goods straight to the customer** (**delivered** once some have
  arrived), while the PO they were bought on is still open ([ship direct](ship-direct-from-supplier.md)).
- **Ready for pickup**, on a BOL the customer picks up ([customer pickups](customer-pickup.md)).

## Buttons

On a confirmed BOL, depending on your permissions:

| Button | Does | Needs |
| --- | --- | --- |
| **Print BOL** | [Prints it](print-a-bol.md) | `despatch.view` |
| **Record return** | [Takes goods back](record-a-customer-return.md) | `despatch.edit` |
| **Raise complaint** | [Records a complaint](../sales/complaints.md) about this shipment | `orders.edit` |
| **Correct BOL** | [Fixes the ship date, pallets, weights, volume or notes](#correct-a-bol) | `despatch.edit` |
| **Change freight** | [Changes the freight line](change-delivery-or-freight.md), while the invoice is pending | `despatch.edit`, `prices.view` |
| **Change delivery** | [Changes method, window, terms, carrier, PRO number](change-delivery-or-freight.md) | `despatch.edit` |
| **Record delivery** | [Records what a carrier or the customer did](record-delivery-from-the-office.md), on a BOL that isn't on a trip | `despatch.edit` |
| **Ready for pickup** | [Says a pickup is packed and waiting](customer-pickup.md) | `despatch.edit` |
| **Nothing more needed…** | [Closes a delivery problem](deliveries-with-a-problem.md) with a reason | `despatch.edit`, `orders.edit` or `invoices.issue` |
| **Email proof of delivery** | [Emails the customer the signed copy](email-proof-of-delivery.md) (a driver-mode delivery, to a customer switched on) | `despatch.edit` |
| **Correct delivery record** | [Puts right what was recorded at the door](change-a-delivery-record.md) | `despatch.edit` |
| **Not delivered** | [Says the load came back](not-delivered.md), from its trip's day until a delivery is recorded | `despatch.edit` |
| **Cancel BOL** | [Undoes the shipment](cancel-a-bol.md), while the invoice is pending | `despatch.edit` |

## Correct a BOL

Typed the wrong weight or pallet count? You don't have to cancel.

1. Click **Correct BOL**.
2. Change **Ship date**, **Pallets** (and the pallets on each line, when there are several),
   **Gross weight (lb)**, **Net weight (lb)**, **Volume (ft³)**, **Notes on the BOL** or the
   **Driver only** note. A line's pallet breakdown is dropped when its pallet count no longer matches.
3. **Update the pallets and freight on pending invoice …** shows, ticked, when the invoice is still
   **To issue** and bills pallets, or freight RL One worked out. Untick it to leave the invoice's
   lines alone. Freight typed by hand never changes.
4. Click **Save**, and print the BOL again if it already went out.

- The ship date is the invoice's date too: a pending invoice follows it, and once the invoice is
  issued the date can't change. Nor can it move across the start of a price increase on what
  shipped, because the price goes by the ship date: [cancel the BOL](cancel-a-bol.md) and ship
  again on the right date.
- An issued invoice never changes. The window says so when it bills pallets: credit the difference
  or bill it on a manual invoice.
- **History** keeps who changed what.
- What shipped, and to whom, can't be corrected here: [cancel the BOL](cancel-a-bol.md) while its
  invoice is pending. For the carrier or the delivery terms, use **Change delivery**.

## Good to know

- Without `prices.view` the invoice total and freight amount are hidden.
- Without `contacts.view` addresses show by name only and the proof of delivery can't be opened.

## Related

- [BOLs](bols.md)
- [Proof of delivery](proof-of-delivery.md)
- [Email proof of delivery to the customer](email-proof-of-delivery.md)
