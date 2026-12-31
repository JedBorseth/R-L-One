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
2. Choose the **Supplier** (type part of the name or code). Give an **Item number** (optional) and/or a **Description** (the
   item's own if left blank).
3. **Quantities**: one to eight, like `1000, 5000, 10000` or `1,000, 5,000`. Anything
   that can't be read as a quantity is refused.
   For an item number the request prints what the supplier needs to price it: its
   inside size, board (grade and flute), print colours and whether it is die cut. When the
   item has no board on it, the page says so before you send.
4. To ask for more items on the same request, click **Add item** and fill in its item number
   or description and its quantities. **Remove** takes an item off.
5. Optional **Reply by** and **Notes for the supplier**.
6. Click **Make request**. Open it from the list.
7. Click **Email supplier**. **To** has the supplier's contact marked **Gets quote requests**
   ([contacts](supplier-contacts-and-addresses.md)), else the supplier's PO email, else its own.
   Check the message, which lists every item with its quantities and names the files that go
   with it, and click **Send email**. It
   goes from orders@rlpackaging.ca, you get a copy, and replies come to you. Once it has gone the
   request is marked sent.
8. Or send it yourself: **Print** it, or **Copy text** and paste it into an email, then click
   **Mark as sent** and say **How** it went and to whom.
9. When the supplier replies, enter the price for each quantity (grouped by item on a list of
   items), **Replied on** and a **Note**, and click **Save reply**. A price
   that can't be read stops the save and says which one. Leave a price blank if they
   did not quote it.

## Drawings and files

Under **Files for the supplier**, upload the drawing, photo or artwork the supplier needs. On a request
made for a quote, **Files on the quote** lists the quote's own: click **Add** to put one on the
request. The request names them, and **Email supplier** attaches them (one too big to attach goes as a
link). If you send it from your own email, attach them yourself. The quote's original paperwork (letters, dockets, which show prices) is never offered.

## For a quote

On the quote, open the **...** menu and click **Ask a supplier for prices**. A new request opens
with the quote's description and quantities filled in; close it to see what has been asked for that
quote already.
The request links back to the quote.

## Use the prices

Once a reply is saved, click **Use these prices** on the request. Everything the supplier priced goes
on the quote in one go.

1. Check the **Quote number** (filled in when the request was made for a quote).
2. Each item priced has a box. Pick **What it is for** and the **Price** (which quantity's to take):
   - **Board**: the quote's board takes the price. For a price per sheet, type the **Sheet width**
     and **Sheet length**: RL One works out the price per MSF. On a quote with several boards, pick
     which one.
   - **Roll stock (chipboard, liner)**: for a price per ton, tonne, pound or kilogram. Check the
     **Weight** (lb/MSF, filled in from the quote or Quoting rates), and type a **Roll width** to add
     the trim. RL One works out the price per MSF and puts it on a sheeter quote, a chipboard
     partition or [pads off a roll](../estimating/quote-a-pad-from-a-roll.md), which work out their own
     trim, so no roll width is asked for. Board priced by weight asks for its weight too.
   - **Outside work** or **A bought-in part**: a cost on each piece, or on the order when the price
     is for the lot. With several quantities priced, **Each quantity at its own price** puts them all on
     the quote, each on its own quantity; pick one instead to use it at every quantity. Board, roll
     stock and one-time charges take one price. **Price it at the quote's margin** is on; turn it off to pass the cost on as it is.
   - **A die, plates or tooling**: a one-time charge.
   - **Leave it out** (when several items are priced): nothing goes on the quote.
3. Click **Use on the quote**. For board, the board form opens with the supplier and price filled in:
   check the grade and flute, and confirm. Then the quote opens with the prices on it.

A US$ supplier's prices come in at the quote's own exchange rate. Using a price again replaces the
line of the same name rather than adding a second. If the quote's own die or plates field still reads
"to be confirmed", the form says so: type the price there instead, so it isn't charged twice.

**Add to the board list** puts a board price in the supplier's price book for everyone instead (needs
`rates.edit`: Quoting, Manager, Admin). Only a draft quote can take a price: requote a sent one first. A price
in a unit that doesn't say what one piece costs (a pallet) is typed on the quote by hand.

## Who is told

Whoever made the request, and whoever wrote the quote it is for, hear on their bell when a colleague
enters the supplier's reply, and in the morning on the **Reply by** day while there is none. Moving
the day reminds again. Switches: **Customer and quote requests** and **Follow-ups and prices due** in
[Notification settings](../general/comments-and-notifications.md).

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
