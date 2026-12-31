---
title: Customer requests
summary: Quote requests and repeat-order requests customers sent from their status link, each waiting to be accepted or declined.
screens: ["/customer-requests", "/customer-requests/$id"]
roles: [sales, estimating, production, purchasing, accounts, manager, admin, readonly]
---

# Customer requests

Customers send these from the order-status link we give them: a request for a **quote** on
something new, or to **order an item again**. Nothing happens until someone opens the request
and accepts it (it becomes a quote or an order) or declines it.

This is not the place for standing instructions. Something a customer wants on every order,
like "no overhang on the pallet" or "dock open mornings only", goes on the customer's record
under **Standing instructions** ([Edit a customer's details](edit-a-customer.md)); the screen
says so at the top, with a link to Customers to open the customer from (or straight to the
customer when the list is filtered to one).

## Where

Sales → **Customer requests**. Needs `sales.view`. The Dashboard shows new requests to Sales.

## The list

Newest first:

| Column | What it is |
| --- | --- |
| Request | Its number; click to open it. |
| Received | When it came in. |
| Kind | Quote or Repeat order. |
| Customer | The account. |
| From | The name the customer gave. |
| Item | For a repeat order, the item; click to open it. |
| What | What they asked for, in their words, or the item's description. |
| Quantity | How many, or each quantity they want quoted. |
| Wanted by | For a repeat order, the date they asked for. |
| Their PO | For a repeat order, if given. |
| Status | New, Accepted or Declined. |
| Became | The quote or order it turned into. |

Filters: **Status**, **Kind** and **Customer** (by name).

## One request

- **Customer**: the account (with its credit status), who asked, their email and phone, and the
  link it came through.
- **What they want quoted**: what it is, quantities, size, style, board grade, colours, closure,
  their reference and notes. Or **What they want to order**: the item, quantity, their PO, wanted
  by and notes.
- **Decision** (once decided): when and by whom, what it became, and the reply sent.

On a new request: **Create quote** or **Create order**, and **Decline**. See
[Handle a customer request](handle-a-customer-request.md).

## Good to know

- **Who hears of it**: the rep linked to the account and the order desk (Sales staff who aren't
  linked to a rep, and anyone an admin ticks **Tell them of customer requests and delivery
  problems** for in [User preferences](../general/user-preferences.md)) get a notification as it arrives, on the bell and their phone
  ([Comments and notifications](../general/comments-and-notifications.md)).
- A request arrives when the customer presses **Ask for a quote** or **Order again** on their
  order-status page. With no requests yet, the list says so.

- Requests come only through a customer's status link opened to requests ("Let them send
  requests"). See [Send a customer an order-status link](order-status-links.md).
- The customer sees each request's status and your reply on their page. RL One sends them no
  email.

## Coming from the old system

Replaces Customer Quote Requests (`PCKt022`) and Customer Order Requests (`PCKt023`) from the
old-system portal, which RL Packaging had switched off
([departures](../../../../docs/departures.md), "Customers get status links, not portal
logons").

## Related

- [Handle a customer request](handle-a-customer-request.md)
- [Send a customer an order-status link](order-status-links.md)
