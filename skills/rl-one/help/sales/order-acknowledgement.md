---
title: Send an order acknowledgement
summary: Email an order's acknowledgement to the customer, or several at once from the order book, or print, download or copy it and mark it sent, and print a batch of them for a range of orders.
screens: ["/orders/$orderNo/acknowledgement", "/orders/acknowledgements", "/orders"]
roles: [sales, manager, admin]
---

# Send an order acknowledgement

The acknowledgement confirms an order to the customer: what they ordered, when, at what price,
to which address and under which PO. Send it after entering an order, and again when it changes.

## Where

- One order: Sales → Sales orders → the order → **Order acknowledgement** (it says
  **Acknowledgement** once sent). The order-entered page links to it too.
- Several to email: Sales → Sales orders, tick them.
- A batch to print or email: Sales → Sales orders → **Print acknowledgements**.

Viewing needs `orders.view` and `prices.view` (it shows selling prices; anyone else is told who can
print it); emailing and **Mark sent** need `orders.edit` (Sales / CSR,
Order desk, Manager, Admin), and emailing `contacts.view` too.

## One order

1. Open the acknowledgement. The page shows it as a PDF, made in your browser. A line above it
   says whether it has been sent, and by whom.
2. Click **Email it**. Check **To** (the contact marked for **Order acknowledgements**, else who
   placed the order, else the account's own email; it says when the address on file is one of RL
   Packaging's own, which won't reach the customer), the subject, the message and the PDF, then
   **Send email**. Nothing goes before that. It goes from orders@rlpackaging.ca; you get a copy, and
   replies come to you. Once it has gone the acknowledgement is marked sent, and you are done.
   Or send it yourself: **Print** it, **Download PDF** and attach the file to your email, or
   **Copy text** and paste it in.
3. If **Send with this acknowledgement** lists item documents (drawings, specifications marked to
   go with the acknowledgement), send them too: they are not attached for you. The acknowledgement lists them as enclosed.
4. If you sent it yourself, press **Mark sent**. "Acknowledgement for order … marked sent" confirms it, and **Back to
   order** and **New order** appear.

When the order changes after that, the order shows **Changed since sent** and a note at the top lists
what changed ("Line 1 price: 1.750, was 1.500"). Press **Send revised acknowledgement**. The new one
is headed **Revised order acknowledgement** and lists the same changes for the customer: email it, or
send it yourself and press **Mark sent again**.

## Email several

1. On Sales orders, tick the orders. The **To acknowledge** tab lists the ones still to send; the
   ticks stay while you search, filter or change tab. Up to 100 at once.
2. Click **Email acknowledgements** in the bar at the bottom. RL One makes one email for each
   customer, with all of theirs in one PDF, and shows them one after another ("Email 1 of 3").
3. For each, check **To**, the message and the PDF, then **Send email**, or **Skip** to go on
   without sending. **Stop here** ends the run.

Nothing goes that you haven't seen and sent. **To** is the contact marked for **Order
acknowledgements**, else everyone who placed one of the orders, else the account's own email. Once
an email has gone, each acknowledgement in it is marked sent. Item documents listed as enclosed are
named in the window: they are not attached, so send them separately.

## A batch

1. Press **Print acknowledgements**.
2. Fill in any of **From order no.**, **To order no.**, **Ordered from** and **Ordered to** (not
   all blank).
3. Tick **Only those not sent yet, or changed since** to leave out the ones already sent.
4. Press **Show acknowledgements**. They come as one PDF, each starting a new page, lowest number
   first, with how many are not sent and how many ask for a PO.
5. **Email customers** sends each customer theirs, as in [Email several](#email-several). Or
   **Print** (or **Download PDF**), send them, then **Mark all sent**.

## Good to know

- Each acknowledgement fits one page when it can: the spacing tightens first, then it shrinks a
  little, never below readable type. One with more than ten lines that still doesn't fit runs
  over several pages: the column headings repeat, a line never splits, the last lines go over
  with the total, and each page says "Order acknowledgement … · Page 2 of 3".
- Our address, phone and email at the top are the ones in Setup → Company.
- Each line has its number, the same as on the order, and a rush line says **Rush**.
- With no customer PO on the order, the acknowledgement asks them for it ("Please send your PO
  number").
- Each line prints "Your ref …" with what the customer calls the item (BOX32), from the item's
  customer ref.
- A line's **Delivery reference** prints as "Your delivery ref …", and a line with
  [call-offs](call-offs.md) lists each delivery: its quantity, date and the customer's reference, then how many are still to be
  called off.
  Changing the schedule marks the acknowledgement **Changed since sent**.
- **Ordered by** prints who placed the order, when the order says.
- **Pallets (estimate)** prints under each item that has a price per pallet: the pallets the
  quantity should take and what they come to. It says the final count is billed on the invoice, and
  it is not in the total.
- A **Make only** line prints **Not billed** instead of a price, and is not in the total.
- A line marked **Exact quantity** says so, and the over/under allowance isn't offered on it.
  **Disposable pallets** prints under its line too.
- A cancelled order's acknowledgement lists the lines it had, marked **Cancelled**, with nothing to
  pay, so the customer can see what won't be made. Email it or mark it sent like any other. If the
  customer had one before the order was cancelled, the order shows **Changed since sent** until the
  new one goes.
- It shows bill-to and ship-to, our quote, terms, the one-time charges billed on the first
  invoice, the total with taxes extra, and the over/under allowance.
- Prices in the list of changes show only to staff who see selling prices; others read that the price
  changed. One sent before January 2027 doesn't know what it said, so its next one is only headed
  Revised.
- Printing records nothing: only emailing it or **Mark sent** does.
- Every email, and any try that didn't go out, is listed on the page.
- A batch run leaves cancelled orders out; tick them in the order book to email them.
- The order book's **To acknowledge** tab lists open orders still to send.

## Coming from the old system

Replaces "Prt Ackn" on Sales Order (`PCKt014`) and Order Acknowledgements (`PCKp033`).
The old system ticked a flag when it printed; RL One records when it was sent and by whom
([departures](../../../../docs/departures.md), "Acknowledgements are marked sent, not
printed").

## Related

- [Enter a sales order](enter-a-sales-order.md)
- [Sales orders](sales-orders.md)
