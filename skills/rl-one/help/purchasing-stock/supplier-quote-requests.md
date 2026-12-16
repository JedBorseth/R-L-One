---
title: Supplier quote requests
summary: Ask a supplier to price an item at the quantities you need, record how it went, and enter their prices.
screens: ["/purchasing/supplier-requests", "/purchasing/supplier-requests/$requestNo"]
roles: [purchasing, manager, admin, estimating]
---

# Supplier quote requests

Ask a supplier to price an item (bought-in work, a product) at up to eight quantities. RL One
sends no email: print the request, save it as PDF, or copy the text into an email.

## Where

Purchasing → **Supplier quote requests**. Needs `purchasing.view`; making, sending and entering
replies need `purchasing.edit`.

## Steps

1. Click **New request**.
2. Choose the **Supplier**. Give an **Item number** (optional) and/or a **Description** (the
   item's own if left blank).
3. **Quantities**: one to eight, like `1000, 5000, 10000`. Optional **Reply by** and **Notes
   for the supplier**.
4. Click **Make request**. Open it from the list.
5. **Print** it, or **Copy text** and paste it into an email.
6. Click **Mark as sent** and say **How** it went and to whom.
7. When the supplier replies, enter the price for each quantity, **Replied on** and a **Note**,
   and click **Save reply**.

## The list

Open requests (not sent, or waiting on a reply) show first. Filter by **Supplier**; tick
**Include replied and cancelled** for the rest. Columns: **Request**, **Status** (draft, sent,
replied, cancelled), **Supplier**, **Item**, **Quantities**, **Reply by**, **Sent**.

## Good to know

- A request can be changed (**Edit**) only until it is sent.
- **Cancel request** keeps it, marked cancelled: tell the supplier if it has gone to them.
- **Mark as sent again** records a resend.

## Coming from OrderlineBOX

Replaces Supplier Requests (`PCKp023`) and Outstanding Supplier Quotes (`PCKp026`).

## Related

- [Supplier prices](supplier-prices.md)
- [Estimating area](../estimating/README.md)
