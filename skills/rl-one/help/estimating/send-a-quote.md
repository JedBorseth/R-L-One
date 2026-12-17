---
title: Send a quote
summary: Email the quote from your own mailbox, record who it went to, and what happens next (the lock, the follow-up task, resends).
screens: ["/quotes/$quoteNo", "/quotes/$quoteNo/print"]
roles: [sales, estimating, manager, admin]
---

# Send a quote

RL One sends no email itself. You send the quote from your own mailbox, as a PDF or pasted
text, and then record the send on the quote so everyone can see what went to whom and at what
prices.

## Where

On the quote, **Mark sent**. Needs `estimating.edit` (Sales / CSR, Estimating, Manager, Admin).

## Steps

1. Make sure the quote is approved if it needs approval ([Approve a quote](approve-a-quote.md));
   Mark sent and Print stay greyed until it is.
2. Get the quote into your email, either way:
   - **Print** → "Save as PDF", and attach it ([Customer's copy](quote-customers-copy.md)), or
   - click **Mark sent**, then **Copy quote text** in the dialog and paste it into the email.
3. Send the email from your mailbox.
4. In the **Send quote …** dialog fill in **Sent to** (email addresses, separated by commas;
   the quote's contact is filled in when it has an email) and a **Note** (what you told them, a
   follow-up date…).
5. Click **Mark sent**.

The quote becomes **Sent** and the send goes into the **Sent log** with who sent it, to whom and
the prices as they went.

## What happens next

- **The quote is locked.** A sent quote stays as the customer got it: customer, contact, title,
  dates, customer notes, inputs and prices no longer change. Internal notes and the customer
  requirements page still can. To change the offer, [Requote](requote.md).
- **A follow-up task** is raised in CRM for the quote's author, due a few working days later
  (5 unless the quoting settings say otherwise). The quote's banner shows "Follow-up due …".
- **Win chance**: set it in the header so the weighted pipeline on the Quotes list counts it.
- **Resending**: ⋯ → **Log another send** records a resend (button **Record send**); the
  follow-up moves with it.
- A quote with a **No board price** column on the customer's copy can't be sent or marked won:
  type a $/MSF for the board first ([Quote editor](quote-editor.md)).
- When the validity runs out the quote shows "Expired" and counts as expired on the list.
- The customer says yes: [convert it](convert-a-quote.md). No: [mark it lost](mark-a-quote-lost.md).

## Coming from OrderlineBOX

OrderlineBOX printed quotations in a batch from Quotations (`PCKp004`) and kept no record of
sends. Several RL One quotes for one customer print together from **Add more quotes** on the
print screen.

## Related

- [Customer's copy](quote-customers-copy.md)
- [Requote](requote.md)
