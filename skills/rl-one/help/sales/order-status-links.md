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
- Every open order of a customer: Sales → Customers → the account → **Customer status link**
  panel.

Seeing links needs `orders.view`; creating and revoking them needs `orders.edit` (Sales / CSR,
Manager, Admin).

## Create and send a link

1. In the **Customer status link** panel, press **New link**.
2. **Stops working**: Never expires, 30 days, 90 days or 1 year.
3. On a customer's link only: tick **Let them send requests** to let them ask for a quote, or to
   repeat an item they have ordered before, from the page
   ([Customer requests](customer-requests.md)).
4. Press **Create link**.
5. **Copy the link now**: press **Copy** and paste it into your own email to the customer. It is
   shown only this once.
6. Press **Done**.

## What the panel shows

Each link with its state (Active, Revoked, Expired), **Takes requests** if it does, who created
it and when, when it expires, and how often and when it was last opened.

## Revoke a link

Press **Revoke** beside an active link, then **Revoke link**. Anyone who opens it sees "This link
is no longer valid". This can't be undone: create a new link if the customer still needs one.

## What the customer sees (`/s/…`)

A page titled **Order status**: for each order, our order number, their PO and the order date;
for each line, the description, quantity ordered and shipped, its progress (In production, Ready
to ship, Part shipped, Shipped), the shipments made, its call-offs, and when the next delivery is
expected. A date that has passed reads "To be confirmed" ("Soon" when the goods are ready).
With requests on, a **Requests** section has **Ask for a quote** and **Order again**, and lists
their requests with our answer.

## Good to know

- Never shown: prices, costs, notes, account details, staff names or other customers' orders.
- The ETA is the line's due date (or next call-off's), later if the production plan says the job
  will finish after it.
- A lost link can't be shown again: RL One keeps only a scrambled copy. Revoke it and create
  another.
- A cancelled order can't get a new link; an existing one says the order was cancelled.
- RL One sends no email: you send the link yourself.

## Coming from OrderlineBOX

OrderlineBOX had a customer portal with logons (`PCKm029`), switched off at RL Packaging. RL One
uses links instead ([departures](../../../../docs/orderline-departures.md), "Customers get status
links, not portal logons").

## Related

- [Handle a customer request](handle-a-customer-request.md)
- [Schedule call-offs](call-offs.md)
