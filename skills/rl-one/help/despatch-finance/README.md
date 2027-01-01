---
title: Delivery, invoicing and finance
summary: How finished goods ship, get to the customer, are invoiced and posted, and how accounts close the period.
screens: []
roles: [admin, manager, purchasing, accounts, sales, driver, readonly]
---

# Delivery, invoicing and finance

This area covers everything after the boxes are made: shipping them on a BOL, getting them to
the customer on our own truck or a carrier, invoicing them, and the accounts work that follows
(issuing, posting to QuickBooks, credit notes, period end).

## How goods go from ready-to-ship to posted

1. **Ready.** A job books finished goods onto pallets. The order line shows on
   **Shipping** under "Ready to ship" once stock is on a pallet.
2. **Ship.** Shipping staff tick the lines for one customer and one delivery address and
   **Create shipment…**. **Ship and invoice** makes the BOL, takes the stock off its
   pallets and raises the invoice, which waits as *To issue*. (Or **Save as draft** first to
   print a picking note, and confirm it once loaded.)
3. **Trip.** A BOL going on our own truck waits for a trip on **Trips**. Shipping staff build
   the day's trips (by hand or with **Plan the day**), print the pick and drop lists and
   press **Truck has left** when it goes.
4. **Delivery.** The driver opens **Driver mode** on their phone, and at each stop records who
   received it, any problem and a signature. That becomes the BOL's proof of delivery. For goods
   going by carrier or picked up, the office uses **Record delivery** on the BOL. One that went
   wrong is listed under **Deliveries with a problem** until it is dealt with.
5. **Issue.** Accounts check the invoice (correct it with **Edit** while it is pending), print
   it, and **Issue** it. It goes into the current accounting period.
6. **Post.** Once keyed into QuickBooks, accounts **Mark posted**, optionally downloading the
   export file. After that it is corrected only by a credit note.
7. **Period end.** Accounts close the period on **Accounting periods**.

Goods that come back are recorded as a **customer return** on their BOL, and credited.

## Who does what

| Who | Does |
| --- | --- |
| Order desk, Production / Planning, Warehouse / Shipping, Manager, Admin (`despatch.edit`) | Shipping, draft BOLs, BOL changes, returns, trips, proof of delivery |
| Driver (`deliveries.drive`) | Driver mode only: their own trips, recording deliveries |
| Order desk, Accounts, Manager, Admin | Manual invoices, correcting pending invoices, issue, post |
| Accounts, Manager, Admin | Credit notes, voids, amendments, periods, credit overrides |
| Admin, Manager (`setup.edit`) | Transport and freight setup |
| Everyone else with a view role | Look at shipments, trips, invoices and reports (prices only with `prices.view`) |

Sales / CSR can see shipments and invoices but cannot ship.

## Pages in this area

Shipping:

- [Shipping screen](despatch-screen.md): lines ready to ship, drafts, recent BOLs.
- [Ship order lines](despatch-order-lines.md): make a BOL and its invoice.
- [Part shipments and over/under](part-shipments-and-over-under.md): ship less or more.
- [Draft BOLs](draft-despatch-notes.md): print a picking note, confirm later.
- [Ship direct from the supplier](ship-direct-from-supplier.md): back-to-back drop-ship.
- [BOLs](bols.md) and [a BOL's page](bol-page.md): find and open shipments.
- [Print a BOL](print-a-bol.md) and [send a blind BOL](blind-bol.md).
- [Change delivery or freight](change-delivery-or-freight.md) and [cancel a BOL](cancel-a-bol.md).
- [Proof of delivery](proof-of-delivery.md): the signed BOL or driver's receipt.
- [Record a delivery from the office](record-delivery-from-the-office.md): a carrier's or a pickup.
- [Customer pickups](customer-pickup.md): ready for pickup, and signing on screen.
- [Deliveries with a problem](deliveries-with-a-problem.md): short, damaged or refused.
- [Customer returns](customer-returns.md), [record one](record-a-customer-return.md),
  [credit one](credit-a-return.md).
- [Delivery requirements](delivery-requirements.md): what's due; reschedule and note.
- [Balance list](balance-list.md): what goes and what is still owed.

Trips and drivers:

- [Trips day board](trips-day-board.md), [build a trip](build-a-trip.md),
  [plan the day](plan-the-day.md), [truck has left and truck is back](trip-status.md).
- [Pick and drop lists](trip-pick-and-drop-lists.md) and [all trips](all-trips.md).
- [Ship a trip's drops](despatch-a-trips-drops.md), and [ship from the planning views](ship-from-planning.md).
- [Delivery schedule](delivery-schedule.md), [by day](delivery-schedule-by-day.md),
  [plan a line onto a trip](plan-an-order-line-onto-a-trip.md).
- [Collection trips](collection-trips.md), [a collection trip](collection-trip-page.md) and
  [collection stops on a delivery trip](collection-stops.md).
- [Driver mode](driver-mode.md), [record a delivery](record-a-delivery.md),
  [not delivered](not-delivered.md), [change a delivery record](change-a-delivery-record.md),
  [no signal](driver-mode-offline.md), [collections](driver-collections.md),
  [cover for a driver](cover-for-a-driver.md).

Invoicing and finance:

- [Invoices](invoices.md) and [an invoice's page](invoice-page.md).
- [Issue and post](issue-and-post-invoices.md) and [print invoices](print-invoices.md).
- [Which correction?](which-correction.md): [edit](correct-a-pending-invoice.md),
  [amend](amend-an-issued-invoice.md), [credit note](raise-a-credit-note.md),
  [void](void-an-invoice.md).
- [Create a manual invoice](raise-a-manual-invoice.md), and the
  [income accounts and charge items](income-accounts-and-charge-items.md) its lines use.
- [Accounting periods](accounting-periods.md) and [close a period](close-a-period.md).
- [Sales tax](sales-tax.md): GST and PST for a filing period, charged and paid.
- [Invoice export](invoice-export.md), with control totals to check against QuickBooks, and [credit overrides](credit-overrides.md).
- [Customer pallets](customer-pallets.md): empty pallets collected, to credit.
- [Sales by rep and commission](sales-by-rep.md).
- [Connect QuickBooks](quickbooks.md): the link to QuickBooks Online.

Setup and reports:

- [Transport setup](transport-setup.md), [set up a driver](set-up-a-driver.md),
  [freight setup](freight-setup.md).
- [Outstanding orders](outstanding-orders.md), [by customer](outstanding-orders-by-customer.md),
  [orders due](orders-due.md), [on-time shipping](report-on-time-shipping.md).

## Words

- **BOL** (bill of lading, packing slip; the old system's despatch note): the document goods ship on. Numbered
  in its own series (600001 on), apart from invoices (500xxx); each prints the other's number.
- **Shipment**: order lines shipped together on a BOL. Confirmed or Cancelled.
- **Draft note** (D1, D2…): a BOL prepared for picking; nothing moves until it is confirmed.
- **Part shipment**: shipping less than a line still owes; the rest stays outstanding.
- **Over/under**: how far over the order quantity a line may ship, the over/under % (10%).
- **Balance**: what a line still owes after a shipment. The **balance list** prints it.
- **Outstanding**: ordered quantity not yet shipped.
- **Call-off**: an order line delivered in dated instalments; each ships on its own.
- **Delivery terms**: method (Our truck, Carrier, Customer pickup), window, freight terms
  (Prepaid, Collect, Third party) and call ahead. Copied from the customer onto each BOL.
- **Carrier**: the freight company, when a carrier takes it.
- **Blind BOL**: a packing slip with no RL Packaging name, logo or address.
- **Drop-ship / direct**: a back-to-back line the supplier ships straight to the customer.
- **Trip** (RT-101…): one run of a truck, with a driver and stops. **Planned**, **Out** or **Done**.
- **Stop / drop**: one BOL on a trip, in driving order.
- **Floor spots**: pallets a truck takes on its floor; times **stacked high** gives its pallets.
- **Load check**: a trip's pallets and weight against its truck's; red when over.
- **Planned order line**: an open order line put on a trip before it ships.
- **Pick list / drop list**: a trip's loading list and its stops list for the driver.
- **Collection trip**: a trip that fetches PO lines from suppliers.
- **Driver**: a setup record with the work email the driver signs in with.
- **Driver mode**: the phone screen drivers use for their day.
- **Proof of delivery (POD)**: the signed receipt or scan kept on the BOL.
- **Outcome**: All good, Short, Damaged, Refused or Not delivered.
- **Delivery problem**: a delivery that went wrong, not credited yet and with no reason why not.
- **Return to credit**: goods back from a customer with no credit note yet, and no reason why not.
- **Customer return**: goods sent back against a BOL, restocked or scrapped.
- **Invoice statuses**: **To issue** (pending, still correctable), **Issued** (sent to the
  customer, waiting for QuickBooks), **Posted** (keyed into QuickBooks), **Void**.
- **Issue vs post**: issuing records accounts have sent it; posting records it is in QuickBooks.
- **Manual invoice**: an invoice not raised by a shipment (tooling, one-off charges).
- **Income account**: the QuickBooks account an invoice line is charged to; one is the default.
- **Charge item**: something billed that is not a part (admin fee, tariff charge), with its own
  account, price and tax; picked on a manual invoice line.
- **Credit note**: a negative invoice against an issued or posted one.
- **Price credit**: a credit line with its own price, for an overcharge.
- **Void**: cancelling a pending manual invoice, or a credit note not posted yet. It keeps its
  number.
- **Amendment**: a change to an issued, unposted invoice, with a reason, kept on record.
- **Account year** (2627 = 2026-27) and **accounting period** (03/2627): what an invoice is
  issued into.
- **Period end**: closing the current period; the next becomes current.
- **On stop**: a customer whose orders and shipments are refused.
- **Credit override**: lets one order or one shipment through for an account on stop.
- **Freight**: a delivery charge line on the shipment's invoice. Off until the owner picks how.
- **Zone**: a delivery area; post codes map to zones.
