---
title: Send an order acknowledgement
summary: Print or copy an order's acknowledgement into an email, mark it sent, and print a batch of them for a range of orders.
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

Viewing needs `orders.view`; **Mark sent** needs `orders.edit` (Sales / CSR, Manager, Admin).
Staff without `prices.view` see it without prices.

## One order

1. Open the acknowledgement. A line above it says whether it has been sent, and by whom.
2. Send it: **Print** it (or print to PDF and attach it), or **Copy text** and paste it into your
   email to the customer.
3. If **Send with this acknowledgement** lists item documents (drawings, specifications marked to
   go with the acknowledgement), attach them too. The acknowledgement lists them as enclosed.
4. Press **Mark sent**. "Acknowledgement for order … marked sent" confirms it, and **Back to
   order** and **New order** appear.

When the order changes after that, the order shows **Changed since sent**: send the new one and
press **Mark sent again**.

## A batch

1. Press **Print acknowledgements**.
2. Fill in any of **From order no.**, **To order no.**, **Ordered from** and **Ordered to** (not
   all blank).
3. Tick **Only those not sent yet, or changed since** to leave out the ones already sent.
4. Press **Show acknowledgements**. They show one a page, lowest number first, with how many are
   not sent and how many ask for a PO.
5. **Print**, send them, then **Mark all sent**.

## Good to know

- With no customer PO on the order, the acknowledgement asks them for it ("Please send your PO
  number").
- Each line prints "Your ref …" with what the customer calls the item (BOX32), from the item's
  customer ref.
- **Pallets for line 1 (estimate)** prints when the item has a price per pallet: the pallets the
  quantity should take and what they come to. It says the final count is billed on the invoice, and
  it is not in the total.
- A **Make only** line prints **Not billed** instead of a price, and is not in the total.
- It shows bill-to and ship-to, our quote, terms, the one-time charges billed on the first
  invoice, the total with taxes extra, and the over/under allowance.
- Printing records nothing: only **Mark sent** does.
- RL One doesn't email the customer itself.
- The order book's **To acknowledge** tab lists open orders still to send.

## Coming from the old system

Replaces "Prt Ackn" on Sales Order (`PCKt014`) and Order Acknowledgements (`PCKp033`).
The old system ticked a flag when it printed; RL One records when it was sent and by whom
([departures](../../../../docs/departures.md), "Acknowledgements are marked sent, not
printed").

## Related

- [Enter a sales order](enter-a-sales-order.md)
- [Sales orders](sales-orders.md)
