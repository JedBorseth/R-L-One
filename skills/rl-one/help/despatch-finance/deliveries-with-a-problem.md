---
title: Deliveries with a problem
summary: Find deliveries that were short, damaged or refused, and deal with each: a return, a lower invoice, a credit note, or a reason why none is needed.
screens: ["/despatches", "/despatches/$despatchNo"]
roles: [purchasing, sales, accounts, manager, admin]
---

# Deliveries with a problem

A delivery that was short, damaged or refused, or a carrier or pickup load that was not delivered,
stays on this list until someone deals with it, so a full invoice doesn't go out unnoticed.

## Where

- Dashboard → **Waiting on you** → **Deliveries with a problem**.
- Delivery and invoicing → **BOLs** → **Delivery problem: To deal with**. The **Problem** column says
  what went wrong.

## Deal with one

Open the BOL. A note above its tabs says what went wrong. Then do one of these:

| What happened | Do this | Needs |
| --- | --- | --- |
| Goods came back to RL | [Record a return](record-a-customer-return.md), then accounts [credits it](credit-a-return.md) or says it needs no credit | `despatch.edit`, then `invoices.credit` |
| The customer shouldn't pay for all of it, invoice **To issue** | [Bill only what arrived](correct-a-pending-invoice.md#bill-only-what-arrived) with **Edit** on the invoice | `invoicing.edit` |
| The customer shouldn't pay for all of it, invoice **Issued** or **Posted** | [Raise a credit note](raise-a-credit-note.md): the short quantity and the reason are filled in | `invoices.credit` |
| None of these is needed | **Nothing more needed…**, say why, **Close the problem** | `despatch.edit`, `orders.edit` or `invoices.issue` |

It then leaves the list, and the BOL says how it was dealt with. A return alone doesn't take it off:
the note says which return waits for its credit. **Open again** undoes
**Nothing more needed**.

If the customer complained, **Raise complaint** in the note starts a
[complaint](../sales/complaints.md) with what went wrong already typed. The delivery stays on the
list until one of the above is done.

A load that was **refused** or not delivered stays on the list while its invoice still bills any of
it. Credit the pallets and other charges with the goods ([Credit a return](credit-a-return.md)), or
the note says what is still billed. If the customer does owe the rest, say so with **Nothing more
needed…**.

## The invoice

Until it is dealt with, the invoice's page, its side sheet and the **Issue** and **Mark posted**
windows warn that the goods didn't all arrive in order. It is only a warning: you can still issue
and post.

## Who is told

The customer's rep and whoever entered the order get a notification, and so does anyone
[watching](../general/comments-and-notifications.md) the BOL or the order. With none of those,
everyone in Sales / CSR or Order desk is told.

## Good to know

- A load that came back on **our own truck** isn't here: it waits on the
  [delivery board](delivery-board.md) for another trip ([Not delivered](not-delivered.md)). Its
  invoice warns all the same.
- Only a credit note raised, or an invoice lowered, after the delivery counts. If it is voided, or the return is cancelled or needs a credit after all,
  the BOL comes back on the list.
- [Correcting the delivery record](change-a-delivery-record.md) to **All good** takes it off too.

## Coming from the old system

New: the old system keeps no record of how a delivery went.

## Related

- [Fix a wrong shipment or invoice](which-correction.md)
- [Customer returns](customer-returns.md)
- [Issue and post invoices](issue-and-post-invoices.md)
