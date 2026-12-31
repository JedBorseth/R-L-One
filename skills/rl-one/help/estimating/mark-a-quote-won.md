---
title: Mark a quote won, for somebody else to convert
summary: Say the customer accepted a quote before anybody makes the item and the order, find the won quotes waiting to be converted, and undo it.
screens: ["/quotes/$quoteNo", "/quotes"]
roles: [sales, estimating, manager, admin]
---

# Mark a quote won, for somebody else to convert

The customer said yes, but somebody else makes the item and enters the order. Mark the quote won: it
waits in a queue until it is converted. To do both yourself, [convert it](convert-a-quote.md)
straight away; that marks it won too.

## Where

On a draft or sent quote, click its [status](change-a-quotes-status.md) and pick **Won…**, on the
quote or on its row in the Quotes list. Or as you complete its follow-up
([Complete a task](../sales/manage-a-crm-task.md#complete-a-task)). Needs `estimating.edit`. Greyed
while the quote still needs approval or AI checking.

## Steps

1. Click the quote's status, then **Won…**.
2. Fill in what they told you: **Quantity**, **Their PO**, **Wanted by**, and anything else under
   **What they said yes to**. All of it is optional. Whoever converts the quote starts from it.
3. Click **Mark won**.

## The queue

Won quotes with no item yet are on the Quotes list's **To convert** tab, and in **Quotes to
convert** on the dashboard's **Waiting on you**. Open one, read the note at the top and click
**Convert to order**, or pick that from its status in the list. It leaves the queue once it has an item.

## Good to know

- Marked by mistake? **Not won yet**, in the quote's status, puts it back to sent, or draft if it was
  never sent. **Lost…** works too, if the customer changed their mind.
- The quote's follow-ups complete themselves when it is won.
- It counts as won from the day it is marked, not the day it is converted.
- The customer wants a sample first? Ask for one on the quote's **Samples** tab: it needs no item
  ([Request a sample](request-a-sample.md#from-a-quote-with-no-item-yet)).

## Related

- [Turn a won quote into an item and order](convert-a-quote.md)
- [Mark a quote lost](mark-a-quote-lost.md)
- [Quotes list](quotes-list.md)
