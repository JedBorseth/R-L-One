---
title: Supplier quote requests
summary: Ask a supplier to price an item, or a list of items, at the quantities you need, record how it went, enter their prices, and use them on a quote.
screens: ["/purchasing/supplier-requests", "/purchasing/supplier-requests/$requestNo"]
roles: [purchasing, manager, admin, estimating]
---

# Supplier quote requests

Ask a supplier to price an item (bought-in work, a product) at up to eight quantities, or a
list of up to twenty items on one request (a kit: a box, its inserts, its tape), each at its
own quantities. Email it from RL One, or print it, save it as PDF, or copy the text into an email
of your own.

## Where

Purchasing → **Supplier quote requests**. Needs `purchasing.view`; making, sending and entering
replies need `purchasing.edit` or `estimating.edit` (Sales / CSR, Order desk, Quoting, Purchasing,
Manager, Admin). Entering or seeing the prices that come back needs `costs.view`.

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
7. Click **Email supplier**. **To** has the supplier's contact marked **Gets quote requests**
   ([contacts](supplier-contacts-and-addresses.md)), else the supplier's PO email, else its own.
   Check the message, which lists every item with its quantities, and click **Send email**. It
   goes from orders@rlpackaging.ca, you get a copy, and replies come to you. Once it has gone the
   request is marked sent.
8. Or send it yourself: **Print** it, or **Copy text** and paste it into an email, then click
   **Mark as sent** and say **How** it went and to whom.
9. When the supplier replies, enter the price for each quantity (grouped by item on a list of
   items), **Replied on** and a **Note**, and click **Save reply**. A price
   that can't be read stops the save and says which one. Leave a price blank if they
   did not quote it.

## For a quote

On the quote, open the **...** menu and click **Ask a supplier for prices**. The page shows what has
been asked for that quote, and **New request** starts from the quote's description and quantities.
The request links back to the quote.

## Use the prices

Once a reply is saved, click **Use these prices** on the request.

1. Pick the **Price**. For a price per sheet, type the **Sheet width** and **Sheet length**: RL One
   works out the price per MSF.
2. Check the **Quote number** (filled in when the request was made for a quote) and, on a quote with
   several boards, which one.
3. Click **Use on the quote**. The board form opens with the supplier and price filled in: check the
   grade and flute, and confirm. The quote's board is now at that price.

**Add to the board list** puts the price in the supplier's price book for everyone instead (needs
`rates.edit`: Quoting, Manager, Admin). Only a draft quote can take a price: requote a sent one
first. A price for finished pieces or a service, not board, is typed on the quote by hand.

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
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Supplier Requests (`PCKp023`) and Outstanding Supplier Quotes (`PCKp026`). The list of
items is the old request's kit list (`PCKt001dk`).

## Related

- [Supplier prices](supplier-prices.md)
- [Quoting area](../estimating/README.md)
