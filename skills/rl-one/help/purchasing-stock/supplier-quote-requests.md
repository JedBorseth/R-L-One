---
title: Supplier quote requests
summary: Ask a supplier to price an item, or a list of items, at the quantities you need, record how it went, and enter their prices.
screens: ["/purchasing/supplier-requests", "/purchasing/supplier-requests/$requestNo"]
roles: [purchasing, manager, admin, estimating]
---

# Supplier quote requests

Ask a supplier to price an item (bought-in work, a product) at up to eight quantities, or a
list of up to twenty items on one request (a kit: a box, its inserts, its tape), each at its
own quantities. RL One sends no email: print the request, save it as PDF, or copy the text into
an email.

## Where

Purchasing → **Supplier quote requests**. Needs `purchasing.view`; making, sending and entering
replies need `purchasing.edit`.

## Steps

1. Click **New request**.
2. Choose the **Supplier**. Give an **Item number** (optional) and/or a **Description** (the
   item's own if left blank).
3. **Quantities**: one to eight, like `1000, 5000, 10000` or `1,000, 5,000`. Anything
   that can't be read as a quantity is refused.
4. To ask for more items on the same request, click **Add item** and fill in its item number
   or description and its quantities. **Remove** takes an item off.
5. Optional **Reply by** and **Notes for the supplier**.
6. Click **Make request**. Open it from the list.
7. **Print** it, or **Copy text** and paste it into an email. Both list every item, numbered,
   with its quantities.
8. Click **Mark as sent** and say **How** it went and to whom.
9. When the supplier replies, enter the price for each quantity (grouped by item on a list of
   items), **Replied on** and a **Note**, and click **Save reply**. A price
   that can't be read stops the save and says which one. Leave a price blank if they
   did not quote it.

## The list

Open requests (not sent, or waiting on a reply) show first. Filter by **Supplier**, or type a
whole item number in **Item no.** to find the open requests that ask for that item, wherever it is
on the request's list of items; tick **Include replied and cancelled** for the rest (with an item
number too, that finds every request for the item). Part of an item number finds nothing. Columns:
**Request**, **Status** (draft, sent, replied, cancelled), **Supplier**, **Item** (the first
item's number), **Description** (the first item, and how many more), **Quantities** (or how many
items), **Reply by**, **Sent**.

## Good to know

- A request can be changed (**Edit**) only until it is sent: its items, their quantities, the
  reply-by date and the notes.
- The quantity numbers (**#**) run through the whole request, so a supplier can quote "#3"
  without naming the item.
- **Cancel request** keeps it, marked cancelled: tell the supplier if it has gone to them.
- **Mark as sent again** records a resend.

## Coming from the old system

Replaces Supplier Requests (`PCKp023`) and Outstanding Supplier Quotes (`PCKp026`). The list of
items is the old request's kit list (`PCKt001dk`).

## Related

- [Supplier prices](supplier-prices.md)
- [Quoting area](../estimating/README.md)
