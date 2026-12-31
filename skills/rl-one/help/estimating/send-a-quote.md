---
title: Send a quote
summary: Email the quote from orders@ in RL One, or give it to the customer yourself (email, in person, by phone) and record it, and what happens next (the lock, the two follow-up tasks, resends).
screens: ["/quotes/$quoteNo", "/quotes/$quoteNo/print"]
roles: [sales, estimating, manager, admin]
---

# Send a quote

Two ways: RL One emails the quote text for you from **orders@rlpackaging.ca** and records the
send in one step, or you give it to the customer yourself (from your own mailbox, in person or by
phone) and record the send. Either way everyone can see what went to whom and at what prices.

## Where

On the quote, **Send 4 prices** (it counts the quantities going). Needs `estimating.edit` (Sales /
CSR, Order desk, Quoting, Manager, Admin).

## Steps

1. Make sure the quote is approved if it needs approval ([Approve a quote](approve-a-quote.md));
   Send and Print stay greyed until it is. The dashboard's **Ready to send** panel lists
   your quotes that can go out (**Everyone** shows the whole team's).
2. In **Quantities and prices**, leave **Send** ticked on the quantities the customer should get.
   The others stay on the quote but are not sent.
3. Click **Send 4 prices**. The **Send quote …** dialog shows the prices going out (it names any
   quantity not sent). **Check the prices** there names typed prices older than the job, a bigger
   quantity that costs more each, and quantities with no cost: go back and fix them, or send if they
   are right. Then either:

### Email it from orders@

4. Pick **Email from orders@**.
5. Check **To** (email addresses, separated by commas; the quote's contact is filled in;
   with no contact, or none with an email, it stays empty for you to fill in, because the customer's
   own email is often their accounts payable), the **Subject** ("Quote" and its number) and the **Message**: the same text
   **Copy quote text** gives. It lists what the customer's copy does: the prices, each or per M,
   the one-time charges (dies, plates, tooling; one with no price yet reads "to be confirmed"),
   the pallets, and US$ prices for a US$ account. Change anything you like. Add a **Note** for the sent log if you
   want (the customer doesn't see it).
6. Click **Send email**.

It always goes from orders@rlpackaging.ca, whoever presses the button. You get a copy at the
address you sign in with, and the customer's replies come to you. The customer's copy goes with it as a PDF (`Quote CPP1001.pdf`), the same
file **Print** on the quote shows ([Customer's copy](quote-customers-copy.md)): it is made when
you press **Send email**, which takes a moment. Your role must be able to print the customer's
copy (it shows selling prices); if it can't, only the text goes, and the dialog says so.

Once it has gone, the quote is marked sent exactly as **Mark sent** does (below): no second
click. If it didn't go, the dialog says why and **nothing is recorded on the quote**:

- "Not sent: email isn't set up here": a test or local copy of RL One without email.
- "Not sent: this test site emails only @rlpackaging.ca addresses": the staging site never
  emails customers. It does send to @rlpackaging.ca addresses, and leaves the rest out.
- "Couldn't send: …": Microsoft refused it or couldn't be reached. Try again, or send it
  yourself.

Every try, sent or not, shows in the **Sent log** with who pressed send.

### Or send it yourself, and record it

4. Leave **I sent it myself** picked. To email it, get the quote into your own email:
   - **Print** → **Download PDF**, and attach it ([Customer's copy](quote-customers-copy.md)), or
   - **Copy quote text** in the dialog and paste it into the email.
5. Send the email from your mailbox, hand the quote over, or read it out.
6. Under **How**, pick **By email**, **In person**, **By phone** or **Another way**.
7. Fill in **Sent to**. By email it needs the addresses, separated by commas; the other ways take a
   name, or can be left blank. The quote's contact is filled in when there is one. Add a **Note** if
   it helps (what you told them, a follow-up date…).
8. Click **Mark sent**.

You can also do this from the [customer's copy](quote-customers-copy.md): after you print or
download a draft, RL One asks whether it went to the customer.

The quote becomes **Sent** and the send goes into the **Sent log** (the quote's **History** tab)
with who sent it, how, to whom and the prices that went; an emailed one says "Emailed from orders@".
It also goes in the customer's **Contact log**, so it counts as their last contact, and an account
whose **Stage** is Lead or Qualified (or a prospect with no stage) moves to **Quoted**.

## What happens next

- **The quote is locked.** A sent quote stays as the customer got it: customer, contact, title,
  dates, customer notes, inputs and prices no longer change. Internal notes and the customer
  requirements page still can. To change the offer, [Requote](requote.md).
- **Two follow-up tasks** are raised in CRM for the account's rep, when an admin has linked that
  rep to a member of staff ([User preferences](../general/user-preferences.md)), else for the
  quote's author: the first due 5 working
  days later, the second 10 working days later (the quoting settings can change either, or set
  0 for none). The quote's banner shows the next one: "Follow-up due …". When each falls due it
  shows on the dashboard's **Quote follow-ups** panel ([Dashboard panels](../general/dashboard-panels.md)).
  Won, converted or lost, the quote's open follow-ups complete themselves.
- **The terms are kept.** Whatever Setup's terms become, a reprint shows the ones the quote was sent
  with ([Customer's copy](quote-customers-copy.md#terms-for-one-quote)).
- **Win chance**: set it in the header so the weighted pipeline on the Quotes list counts it.
- **Resending**: ⋯ → **Log another send** opens the same dialog: **Email from orders@** emails
  it again, or **Record send** records a resend you sent yourself. The follow-ups move with it
  (no new ones).
- A quote with **No board price** at a quantity ticked to send can't be sent or marked won: type
  **Your $/MSF** for the board first ([Quote editor](quote-editor.md)), the chipboard's price on a
  partition, or the roll's **Cost per ton** and **Weight per MSF** on a sheeter quote or a
  pad on roll stock.
- A quote with a size missing can't be sent or marked won, on any type but Kitted: a box's length,
  width or depth, a partition's, a sheet's, a laminated quote's blank. The editor says which. A
  Custom quote needs its inside size only when its style is RSC, HSC, FOL or Tray.
- When the validity runs out the quote shows "Expired" and counts as expired on the list. Sending
  it then warns that the old date goes out, and offers **Re-date to today** (a draft: its prices
  are worked out again, so check them) or **Requote from today** (a sent quote: a new version at
  the prices sent). With a price increase since, either can include it.
- A part of a [multi-part quote](multi-part-quotes.md) goes with all its other parts, or none do.
- The customer says yes: [convert it](convert-a-quote.md), or [mark it won](mark-a-quote-won.md) for
  somebody else to convert. No: [mark it lost](mark-a-quote-lost.md).

## Coming from the old system

The old system printed quotations in a batch from Quotations (`PCKp004`), could email one from
your own setup, and kept no record of sends. RL One emails only from orders@. Several RL One quotes for one customer print together from **Add more quotes** on the
print screen.

## Related

- [Customer's copy](quote-customers-copy.md)
- [Requote](requote.md)
