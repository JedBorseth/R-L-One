---
title: Change a quote's status
summary: Click a quote's status, on the quote or in the Quotes list, to convert it, approve it, mark it sent, won or lost, or undo one marked by mistake.
screens: ["/quotes", "/quotes/$quoteNo"]
roles: [sales, estimating, manager, admin]
---

# Change a quote's status

A quote's status is a button. Click it and pick what happened; you don't have to open the quote.

## Where

- Sales → **Quotes**: the **Status** on any row.
- On a quote: the status beside its number.

It shows an arrow when you can change it. Most changes need `estimating.edit`.

## Steps

1. Click the status.
2. Pick the change. One that has to wait is greyed and says what for, such as "Needs approval first".

| Pick | When | What happens |
| --- | --- | --- |
| **Convert to order** (**Convert to item** for roles that don't enter orders) | They accepted it. | Asks for the quantity, PO and date, and makes the item and the order ([Convert](convert-a-quote.md)). |
| **Approve…** | You approve quotes and this one isn't approved. | Opens it to look over, then approve, send back or reject ([Approve a quote](approve-a-quote.md)). |
| **Submit for approval…** | It needs approval. | Tells an approver. |
| **Sent…** | The customer has the prices. | Emails it or records who got it ([Send a quote](send-a-quote.md)). |
| **Won…** | They said yes and somebody else converts it. | It waits on **To convert** ([Mark a quote won](mark-a-quote-won.md)). |
| **Lost…** | They said no. | Asks why ([Mark a quote lost](mark-a-quote-lost.md)). |
| **Not won yet**, **Not lost** | It was marked by mistake. | Back to sent, or draft if it was never sent. |
| **Take back approval…** | You approved it and changed your mind, before it is sent. | It waits for approval again. |

## What each status means

| Status | Means |
| --- | --- |
| Draft | Being worked on. |
| Draft, needs approval | Must be submitted and approved before it goes to the customer. |
| Awaiting approval | With an approver. |
| Approved | Ready to send or convert. |
| Sent | With the customer. |
| Won, to convert | They said yes; no item or order yet. |
| Won | Converted to an item. |
| Lost | They said no. |

## Good to know

- An approved quote needs nothing else before it is converted: you don't have to mark it sent or won
  first.
- A converted quote stays won, because its item and order exist. If the customer changed their mind,
  cancel the order.
- To change the prices of a sent quote, [requote](requote.md) it: the sent one stays as the customer
  got it.
- To mark several lost at once, tick them in the list
  ([Mark several quotes lost](quotes-list.md#mark-several-quotes-lost)).

## Related

- [Quotes list](quotes-list.md)
- [Quote editor](quote-editor.md)
