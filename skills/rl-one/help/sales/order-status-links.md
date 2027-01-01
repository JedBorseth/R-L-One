---
title: Send a customer an order-status link
summary: Give a customer a web link, with no sign-in, showing one order's or all their open orders' progress, shipments and ETAs, and optionally let them send requests.
screens: ["/s/$token", "/orders/$orderNo", "/customers/$code"]
roles: [sales, manager, admin]
---

# Send a customer an order-status link

Customers don't sign in to RL One. Instead, send them a link to a page that shows where their
order is: what was ordered, what has shipped, and when the rest should ship. No prices.

## Where

- One order: Sales → Sales orders → the order → **Customer status link** panel.
- Every open order of a customer: Sales → Customers → the account → **Details** tab →
  **Customer status link** panel.

Seeing links needs `orders.view`; creating, replacing and revoking them needs `orders.edit` (Sales /
CSR, Order desk, Manager, Admin).

## Create and send a link

1. In the **Customer status link** panel, press **New link**.
2. **Stops working**: Never expires, 30 days, 90 days or 1 year.
3. On a customer's link only: tick **Let them send requests** to let them ask for a quote, or to
   repeat an item they have ordered before, from the page
   ([Customer requests](customer-requests.md)).
4. Press **Create link**.
5. **Copy the link now**: press **Copy link** and paste it into your own email to the customer.
   This is the only time the full link is shown; if it is lost later, replace it (below).
6. Press **Done**.

## What the panel shows

Each link with its state (Active, Revoked, Expired), **Takes requests** if it does, who created
it and when, when it expires, and how often and when it was last opened. A link shows only its
first characters (`/s/HxVkP1…`), to tell links apart: the full link can't be shown again.

## Replace a lost link

If you didn't copy the link, or need to send it to the customer again:

1. Press **Replace link** beside the active link.
2. Read the warning: the old link stops working straight away, for anyone who has it.
3. Press **Replace link**. RL One revokes the old link and makes a new one with the same last
   day (and still taking requests, if it did) in one step.
4. **Copy the link now**: press **Copy link** and send the new link to the customer, then
   **Done**.

The old link shows as Revoked, by you; the new one is listed above it as Active.

## Revoke a link

Press **Revoke** beside an active link, then **Revoke link**. Anyone who opens it sees "This link
is no longer valid". This can't be undone: if the customer still needs a link, use **Replace
link** instead.

## What the customer sees (`/s/…`)

A page titled **Order status**: for each order, our order number, their PO and the order date;
for each line, the description, their own part number (the item's **Customer ref**), quantity
ordered and shipped, its progress (below),
the shipments made, its call-offs, and when the next delivery is expected. 

| Progress | It means |
| --- | --- |
| Order received | We have the order; nothing is planned for it yet |
| Waiting for materials | We make it, and its board isn't here yet |
| Scheduled | We make it, and it is planned; nobody has started it |
| In production | Work on it has started |
| On order | Goods we buy in, not here yet |
| Ready to ship, Part shipped, Shipped | As it says |

What is sold from stock, with no job, is ready once the free stock covers it after the deliveries due
before it. Of several call-offs, the first can be ready while the later ones are not.

Each shipment shows its quantity, date and BOL number. Once our driver has confirmed the delivery
on their phone it also shows the day and who signed for it, with a **Proof of delivery** link that
opens the signature (never the photo or the driver's note).

A shipment that went by carrier names the carrier and its **PRO number**, so the customer can track
it. A signed BOL you uploaded opens from the same **Proof of delivery** link when
**The customer can open it from their order-status page** is ticked on the BOL
([Proof of delivery](../despatch-finance/proof-of-delivery.md)).

A date that has passed reads "To be confirmed" ("Soon" when the goods are ready). So does the rest of
a part shipped line that nothing is making: no job, no PO and none in stock.
With requests on, a **Requests** section has **Ask for a quote** and **Order again**, and lists
their requests with our answer. Quantities can be written "2,500", "5k" or "500, 1000": the form
shows how it read them, and asks again for anything that isn't a whole number. If RL One can't read
the order just then, the page says it couldn't be loaded and has a **Try again** link.

## Good to know

- Never shown: prices, costs, notes, delivery photos, account details, staff names or other customers' orders.
- The ETA is the line's due date (or next call-off's), later if the production plan says the job
  will finish after it, or if a supplier's goods bought for it are now
  [expected](../purchasing-stock/chase-late-purchase-orders.md) after it.
- A lost link can't be shown again: RL One keeps only a scrambled copy, so nobody who reads
  the database can open a customer's page. Use **Replace link** to get a working one.
- A cancelled order can't get a new link, or have its link replaced; an existing one says the
  order was cancelled. An expired or revoked link can't be replaced: create a new one.
- RL One doesn't email the link: you send it yourself.

## Coming from the old system

The old system had a customer portal with logons (`PCKm029`), switched off at RL Packaging. RL One
uses links instead ([departures](../../../../docs/departures.md), "Customers get status
links, not portal logons").

## Related

- [Handle a customer request](handle-a-customer-request.md)
- [Schedule call-offs](call-offs.md)
