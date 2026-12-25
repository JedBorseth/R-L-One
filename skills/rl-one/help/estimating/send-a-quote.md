---
title: Send a quote
summary: Email the quote from your own mailbox, record who it went to, and what happens next (the lock, the two follow-up tasks, resends).
screens: ["/quotes/$quoteNo", "/quotes/$quoteNo/print"]
roles: [sales, estimating, manager, admin]
---

# Send a quote

RL One sends no email itself. You send the quote from your own mailbox, as a PDF or pasted
text, and then record the send on the quote so everyone can see what went to whom and at what
prices.

## Where

On the quote, **Send 4 prices** (it counts the quantities going). Needs `estimating.edit` (Sales / CSR, Quoting, Manager, Admin).

## Steps

1. Make sure the quote is approved if it needs approval ([Approve a quote](approve-a-quote.md));
   Send and Print stay greyed until it is. The dashboard's **Ready to send** panel lists
   your quotes that can go out (**Everyone** shows the whole team's).
2. In **Quantities and prices**, leave **Send** ticked on the quantities the customer should get.
   The others stay on the quote but are not sent.
3. Get the quote into your email, either way:
   - **Print** → "Save as PDF", and attach it ([Customer's copy](quote-customers-copy.md)), or
   - click **Send 4 prices**, then **Copy quote text** in the dialog and paste it into the email.
4. Send the email from your mailbox.
5. In the **Send quote …** dialog check the prices going out (it names any quantity not sent) and
   fill in **Sent to** (email addresses, separated by commas;
   the quote's contact is filled in when it has an email) and a **Note** (what you told them, a
   follow-up date…).
6. Click **Mark sent**.

The quote becomes **Sent** and the send goes into the **Sent log** (the quote's **History** tab)
with who sent it, to whom and the prices that went.

## What happens next

- **The quote is locked.** A sent quote stays as the customer got it: customer, contact, title,
  dates, customer notes, inputs and prices no longer change. Internal notes and the customer
  requirements page still can. To change the offer, [Requote](requote.md).
- **Two follow-up tasks** are raised in CRM for the quote's author: the first due 5 working
  days later, the second 10 working days later (the quoting settings can change either, or set
  0 for none). The quote's banner shows the next one: "Follow-up due …". When each falls due it
  shows on the dashboard's **Quote follow-ups** panel ([Dashboard panels](../general/dashboard-panels.md)).
  Won, converted or lost, the quote's open follow-ups complete themselves.
- **Win chance**: set it in the header so the weighted pipeline on the Quotes list counts it.
- **Resending**: ⋯ → **Log another send** records a resend (button **Record send**); the
  follow-ups move with it (no new ones).
- A quote with **No board price** at a quantity ticked to send can't be sent or marked won: type
  **Your $/MSF** for the board first ([Quote editor](quote-editor.md)).
- A box with no length, width or depth can't be sent: the editor says which size is missing.
- When the validity runs out the quote shows "Expired" and counts as expired on the list.
- The customer says yes: [convert it](convert-a-quote.md). No: [mark it lost](mark-a-quote-lost.md).

## Coming from the old system

The old system printed quotations in a batch from Quotations (`PCKp004`) and kept no record of
sends. Several RL One quotes for one customer print together from **Add more quotes** on the
print screen.

## Related

- [Customer's copy](quote-customers-copy.md)
- [Requote](requote.md)
