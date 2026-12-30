---
title: Handle a customer request
summary: Turn a customer's quote request into a quote, or their repeat-order request into an order, or decline it with a reply they see on their status page.
screens: ["/customer-requests/$id"]
roles: [sales, estimating, manager, admin]
---

# Handle a customer request

A customer asked, on their status page, for a quote or to have an item made again. Accept it (a
quote or an order is raised under the normal rules) or decline it. Either way, the customer
sees your answer on their page.

## Where

Sales → **Customer requests** → the request. Accepting or declining a **quote** request needs
`estimating.edit` (Sales / CSR, Quoting, Manager, Admin); a **repeat order** request needs
`orders.edit` (Sales / CSR, Manager, Admin).

## A quote request

1. Read **What they want quoted**.
2. Press **Create quote**.
3. Optionally write a **Reply to the customer (optional)**, shown on their status page.
4. Pick the type of quote. The quote starts for the customer, titled with what they asked for,
   with the request in its internal notes, and opens.
5. Price it and send it as usual ([Quotes](../estimating/quotes-list.md)).

## A repeat-order request

1. Read **What they want to order**: the item, quantity, their PO and when they want it.
2. Press **Create order**.
3. Check **Quantity**, **Due** and **Customer PO** (filled in from the request). A warning shows
   when the customer wants a PO on every order and there is none, or when another of their orders
   already has this PO (with a link to it). Neither stops you.
4. Optionally write a **Reply to the customer**.
5. Press **Enter order**. The order is entered with a job, at the item's price on file, and opens.
6. Send the acknowledgement as for any order
   ([Send an order acknowledgement](order-acknowledgement.md)).

## Decline

1. Press **Decline**.
2. **Reply to the customer** (required): why, in a sentence they will read.
3. Press **Decline request**.

## Good to know

- The order is refused, as in order entry, when the account is on stop ("The account is on stop:
  an order can't be raised until Accounts lift the stop"), the item isn't approved or live, or
  the line is below its minimum order value.
- The customer's page never shows prices; they see "Waiting for us", then **Accepted** with our
  quote or order number, or **Declined**, with your reply.
- RL One doesn't email them. Phone or email them yourself if it's urgent.
- A decided request can't be changed. It shows when and by whom it was decided, and what it
  became.

## Coming from the old system

Replaces accepting and rejecting portal requests in Customer Quote Requests (`PCKt022`) and
Customer Order Requests (`PCKt023`).

## Related

- [Customer requests](customer-requests.md)
- [Send a customer an order-status link](order-status-links.md)
