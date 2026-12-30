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
  Freight, Lines, Total quantity, Narrative, BOL (Standard or Blind) and Created.
- **Proof of delivery**: the signed receipt or scan, or "Missing". For a delivery our driver
  confirmed, **Emailed to the customer** lists each proof of delivery email (Automatic or Sent
  by hand) and each that didn't go out, with why ("Proof of delivery not emailed: no email
  address"). A load that came back shows **Not delivered**, why, and the trip it is going again on
  or that it waits for one ([Not delivered](not-delivered.md)). **Earlier records** lists the
  attempts and records before the one that stands.
- **Lines**: Customer PO, Order / line, Job, Item, Description, **Delivery ref**
  (the line's delivery reference), Quantity, **Shipped before** (what earlier BOLs shipped of the
  line), **To follow** (what was still to ship once this one went), Closed line (Yes when it
  shipped the line in full) and Pallets. The job opens the job, and the item opens the item at
  the version shipped (a stock part opens its stock page).
- **Returns**: goods the customer sent back against this BOL.
- **Complaints**: what the customer [complained about](../sales/complaints.md) on this BOL, when they have.

## Buttons

On a confirmed BOL, depending on your permissions:

| Button | Does | Needs |
| --- | --- | --- |
| **Print BOL** | [Prints it](print-a-bol.md) | `despatch.view` |
| **Record return** | [Takes goods back](record-a-customer-return.md) | `despatch.edit` |
| **Raise complaint** | [Records a complaint](../sales/complaints.md) about this shipment | `orders.edit` |
| **Change freight** | [Changes the freight line](change-delivery-or-freight.md), while the invoice is pending | `despatch.edit`, `prices.view` |
| **Change delivery** | [Changes method, window, terms, carrier, PRO number](change-delivery-or-freight.md) | `despatch.edit` |
| **Email proof of delivery** | [Emails the customer the signed copy](email-proof-of-delivery.md) (a driver-mode delivery, to a customer switched on) | `despatch.edit` |
| **Correct delivery record** | [Puts right what was recorded at the door](change-a-delivery-record.md) | `despatch.edit` |
| **Not delivered** | [Says the load came back](not-delivered.md), from its trip's day until a delivery is recorded | `despatch.edit` |
| **Cancel BOL** | [Undoes the shipment](cancel-a-bol.md), while the invoice is pending | `despatch.edit` |

## Good to know

- Without `prices.view` the invoice total and freight amount are hidden.
- Without `contacts.view` addresses show by name only and the proof of delivery can't be opened.

## Related

- [BOLs](bols.md)
- [Proof of delivery](proof-of-delivery.md)
- [Email proof of delivery to the customer](email-proof-of-delivery.md)
