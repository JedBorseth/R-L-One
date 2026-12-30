---
title: A record's tabs
summary: Documents, comments, history and notes are tabs under a record's header; a tinted tab with a number has something in it.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# A record's tabs

A record's page keeps its documents, comments, history and notes on tabs right under its header, so
you don't scroll to the bottom for them.

## Where

On every customer, supplier, item, quote, sales order, job, purchase order, BOL, invoice, goods
received note, supplier invoice, customer return and collection trip. A quote
opens on **Quote** and has tabs of its own, **Board and costing** and **Customer requirements**
([Quote editor](../estimating/quote-editor.md)).

| Tab | What it holds | On |
| --- | --- | --- |
| **Details** | The record itself. Customers and suppliers open on their orders instead, with more tabs for contacts, addresses and prices; a customer's **Details** is the second. | all |
| **Order history**, **Jobs**, **Samples** | The item's order lines, the jobs that made it, and its [samples](../estimating/samples.md), over every version | items |
| **Documents** | [Files](files-on-records.md), and an item's linked documents | all but invoices |
| **Comments** | The [conversation about the record](comments-and-notifications.md) | all |
| **History** | [Who changed what, and when](record-history.md) | all |
| **Notes** | What was typed in the record's notes: an order's special instructions, an item's notes, a job's notes | customers, suppliers, items, orders, jobs, purchase orders |

## Good to know

- **A tinted tab with a number has something in it**: "Documents 3" is three documents. A plain
  tab is empty. History always has entries, so it is never tinted.
- **Watch**, at the right of the tabs (just a star on a phone), tells you of the record's new
  comments and key changes ([Watch a record](comments-and-notifications.md)).
- Notes are read here and changed where they always were: the record's **Edit**, or the pencil on
  an order's Delivery.
- The open tab is in the address (`?tab=documents`), so you can send someone a link to it, and
  Back returns to it.
- Clicking a comment's notification opens the record on Comments, at that comment.
- Warnings, the status and the main buttons stay above the tabs whichever one is open.
- Every tab is always in view: on a narrow screen the tabs wrap onto a second line. On a phone,
  and in compact view, they stay on one row: swipe or scroll it sideways. With the keyboard, use the left and right arrows.
- You don't see a tab you may not open: without the right to see contact details, customers, orders,
  BOLs, customer returns and trips have no Documents tab; an item has no Order history tab without
  `orders.view`, and no Jobs tab without `production.view`.
- Printing a record prints the same document whichever tab is open.

## Coming from the old system

The old system's records had tabs for details, documents, notes and history, and a tab changed
colour when it held something. RL One's work the same way, and say how many.

## Related

- [Files on a record](files-on-records.md)
- [A record's History](record-history.md)
- [Comments, @mentions and notifications](comments-and-notifications.md)
