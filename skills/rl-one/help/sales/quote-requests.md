---
title: Quote requests
summary: Record what somebody asked us to price, who is to price it and by when, work through the queue, and start the quote from it.
screens: ["/quote-requests", "/quote-requests/$requestNo", "/quotes/new"]
roles: [sales, estimating, manager, admin, purchasing, accounts, production, readonly]
---

# Quote requests

What somebody asked RL Packaging to price, by phone, email or in person: who, what, the files they
sent, the day the price is due and the estimator who has it. It takes the place of the Trello
quoting board.

## Where

Sales → **Quote requests**. Needs `sales.view` to read, and `estimating.edit` or `sales.edit` (Sales
/ CSR, Order desk, Quoting, Accounts, Manager, Admin) to record or change one. Starting the quote
needs `estimating.edit`.

## Record one

1. Click **New request**.
2. Pick the **Customer or prospect**. For somebody not on file, leave it on **Not on file** and
   type the **Company**.
3. Pick the **Contact**, or type **Who asked**, **Their email** and **Their phone**.
4. **What is wanted**: a line, such as "Shipper for 12 bottles". Put sizes, quantities, board and
   print in **Details**.
5. **What to ask**: size, board, **First quantity** and **Later quantity**, print, what goes in it and
   how heavy, delivery limits, **One time or repeat**, budget and what they pay now. All optional: fill
   in what they tell you while you have them on the phone. Sizes are in inches, as a decimal
   or a fraction (`5.125` or `5 1/8`).
6. Optional: **Assigned to** (one of our own people, who is told on their bell) and **Price due
   by**. Assigned to nobody, everyone in Quoting is told.
7. Click **Record request**. Its page opens: add drawings, photos and emails on its **Documents**
   tab.

## The queue

The list shows what is still **To be priced**, the soonest due first; a late one says so. Filter by
**Status**, **Customer**, **Assigned to**, **Assigned to nobody** or **Late** (past the day the price
was due), or search for words in it.
**Export CSV** downloads the list as filtered.

| Status | Means |
| --- | --- |
| New | No quote started. |
| Quoting | A quote started from it is still a draft. |
| Quoted | Every quote started from it has gone out. |
| Closed | Somebody closed it. |

Nobody moves a request along: it follows its quotes.

## Start the quote

On the request, click **Start quote** and pick the type. The quote takes the request's customer,
contact and title, its details as internal notes, and its files. Where the type's form has them, it
starts at the size and quantities asked for; everything under **What to ask** is in the internal
notes. **Die cut** with a depth asked for opens as a roll-over tray (a mailer when the request
says mailer) at its three sizes: change the style if it is another. The board and print they want
show above the form as **Asked for**, for whoever prices and approves it; pick them on the quote,
since nothing said there prints for the customer. **Start another quote** makes a
second one from the same request. The quote's top line links back to the request.

To answer it with a variation of a quote already made for it, open that quote and use **⋯** →
**Duplicate for quote request 12**. A plain **Duplicate** is not linked to the request.

## Who is told, and when

- **A new request**: whoever it is assigned to, or everyone in Quoting while nobody has it.
- **The day the price is due**: its estimator, or everyone in Quoting, in the morning. Once for each
  due date; moving the date reminds again.
- **Priced, approved or refused**: whoever recorded it, when a colleague submits a quote for it and
  when the approver answers. The quote is under their **Mine** on the Quotes list.
- **Quoted or closed**: whoever recorded it, when a colleague sends a quote for it or closes it.

Nobody is told of what they did themselves. The dashboard's **Waiting on you** counts **Quote
requests to price** and **Quote requests late**. Switch the notifications on or off in
[Notification settings](../general/comments-and-notifications.md).

## Close one

**Close request** takes it off the queue, with a reason if you like: priced by phone, went
elsewhere, changed their mind. **Open again** puts it back.

## Good to know

- A closed request can't be changed or quoted until it is opened again.
- Changing the request later does not change quotes already started from it.
- A requote answers the same request, so the request reads **Quoting** again while it is a draft.
- Claude can record a request for you, if you connected it ([Connect Claude](../general/connect-claude.md)).
- What customers send from their own order-status page is on
  [Customer requests](customer-requests.md), not here.

## Coming from the old system

The old system starts at the quote and has no record of what was asked for.

## Related

- [Quotes](../estimating/quotes-list.md)
- [Ask a supplier for prices](../purchasing-stock/supplier-quote-requests.md)
