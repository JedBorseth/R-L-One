---
title: Send an order acknowledgement
summary: Email an order's acknowledgement to the customer, or print, download or copy it and mark it sent, and print a batch of them for a range of orders.
screens: ["/orders/$orderNo/acknowledgement", "/orders/acknowledgements", "/orders"]
roles: [sales, manager, admin]
---

# Send an order acknowledgement

The acknowledgement confirms an order to the customer: what they ordered, when, at what price,
to which address and under which PO. Send it after entering an order, and again when it changes.

## Where

- One order: Sales → Sales orders → the order → **Order acknowledgement** (it says
  **Acknowledgement** once sent). The order-entered page links to it too.
- A batch: Sales → Sales orders → **Print acknowledgements**.

Viewing needs `orders.view`; **Email it** and **Mark sent** need `orders.edit` (Sales / CSR,
Order desk, Manager, Admin). Staff without `prices.view` see it without prices.

## One order

1. Open the acknowledgement. The page shows it as a PDF, made in your browser. A line above it
   says whether it has been sent, and by whom.
2. Click **Email it**. Check **To** (the contact marked for **Order acknowledgements**, else who
   placed the order, else the account's own email), the subject, the message and the PDF, then
   **Send email**. Nothing goes before that. It goes from orders@rlpackaging.ca; you get a copy, and
   replies come to you. Once it has gone the acknowledgement is marked sent, and you are done.
   Or send it yourself: **Print** it, **Download PDF** and attach the file to your email, or
   **Copy text** and paste it in.
3. If **Send with this acknowledgement** lists item documents (drawings, specifications marked to
   go with the acknowledgement), send them too: they are not attached for you. The acknowledgement lists them as enclosed.
4. If you sent it yourself, press **Mark sent**. "Acknowledgement for order … marked sent" confirms it, and **Back to
   order** and **New order** appear.

When the order changes after that, the order shows **Changed since sent**: email the new
one, or send it yourself and press **Mark sent again**.

## A batch

1. Press **Print acknowledgements**.
2. Fill in any of **From order no.**, **To order no.**, **Ordered from** and **Ordered to** (not
   all blank).
3. Tick **Only those not sent yet, or changed since** to leave out the ones already sent.
4. Press **Show acknowledgements**. They come as one PDF, each starting a new page, lowest number
   first, with how many are not sent and how many ask for a PO.
5. **Print** (or **Download PDF**), send them, then **Mark all sent**.

## Good to know

- Each acknowledgement fits one page when it can: the spacing tightens first, then it shrinks a
  little, never below readable type. One with more than ten lines that still doesn't fit runs
  over several pages: the column headings repeat, a line never splits, the last lines go over
  with the total, and each page says "Order acknowledgement … · Page 2 of 3".
- With no customer PO on the order, the acknowledgement asks them for it ("Please send your PO
  number").
- Each line prints "Your ref …" with what the customer calls the item (BOX32), from the item's
  customer ref.
- A line's **Delivery reference** prints as "Your delivery ref …", and a line with
  [call-offs](call-offs.md) lists each delivery: its quantity, date and the customer's reference.
  Changing the schedule marks the acknowledgement **Changed since sent**.
- **Ordered by** prints who placed the order, when the order says.
- **Pallets for line 1 (estimate)** prints when the item has a price per pallet: the pallets the
  quantity should take and what they come to. It says the final count is billed on the invoice, and
  it is not in the total.
- A **Make only** line prints **Not billed** instead of a price, and is not in the total.
- A line marked **Exact quantity** says so, and the over/under allowance isn't offered on it.
  **Disposable pallets** prints under its line too.
- A cancelled order's acknowledgement lists the lines it had, marked **Cancelled**, with nothing to
  pay, so the customer can see what won't be made.
- It shows bill-to and ship-to, our quote, terms, the one-time charges billed on the first
  invoice, the total with taxes extra, and the over/under allowance.
- Printing records nothing: only emailing it or **Mark sent** does.
- Every email, and any try that didn't go out, is listed on the page.
- A batch is printed, not emailed: email each from its own page.
- The order book's **To acknowledge** tab lists open orders still to send.

## Coming from the old system

Replaces "Prt Ackn" on Sales Order (`PCKt014`) and Order Acknowledgements (`PCKp033`).
The old system ticked a flag when it printed; RL One records when it was sent and by whom
([departures](../../../../docs/departures.md), "Acknowledgements are marked sent, not
printed").

## Related

- [Enter a sales order](enter-a-sales-order.md)
- [Sales orders](sales-orders.md)
