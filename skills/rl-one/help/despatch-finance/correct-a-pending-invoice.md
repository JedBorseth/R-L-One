---
title: Correct a pending invoice
summary: Change a To issue invoice's customer PO, notes, each line's price, tax code and PO, and the gaps between its lines before it is issued.
screens: ["/invoices/$invoiceNo", "/invoices"]
roles: [accounts, manager, admin]
---

# Correct a pending invoice

Before an invoice is issued it can be corrected freely, with no record needed.

## Where

The invoice (page or side sheet) → **Edit**. Shown on an invoice or manual invoice that is
**To issue**. Needs `invoicing.edit` and `prices.view` (Accounts, Manager, Admin).

## Steps

1. Open the invoice and click **Edit**.
2. Change the **Customer PO** and **Notes**, and on each line the **Price**, **Tax code**,
   PO and the income account under its description. A charge's **Quantity** can change too:
   correct the number of **Pallets** here.
3. To add or remove extra space between lines on the printed invoice, tick or untick **Gap
   above line …** under a line (every line but the first has one).
4. Check Goods, Tax and Total at the bottom.
5. Click **Save invoice**. RL One says "Invoice … saved" with the new total.

## The tax warning

A **Tax warning** at the top of a To issue invoice means its goods went to another province or
country than the customer is billed in, and lines are taxed at the customer's code. It goes away
when no line is on the customer's code any more, or when the delivery address is given that same
code by name because it is right. See [Which tax code is
used](../sales/delivery-addresses.md#which-tax-code-is-used).

## Good to know

- When a customer's PO comes in after shipping, saving it on the order can put it on the invoice
  too ([the customer's PO](../sales/change-order-details.md#the-customers-po)).
- An invoice [held for a price dispute](../sales/hold-for-a-price-dispute.md) can still be edited:
  correct the price, then clear the hold.
- The **Pallets** line bills the pallets on the BOL's lines (else the stock pallets they came from)
  at the order line's price per pallet. A pallet two lines share is billed once. A drop-ship BOL
  with no pallet count has no Pallets line.
- Goods quantities come from the BOL: to change what shipped, [cancel the BOL](cancel-a-bol.md) and
  ship again.
- The invoice date is set when it is issued.
- A new price works the line's goods and tax out again, and a new tax code its tax; a PO or
  gap alone leaves the values as they were.
- A new invoice with goods and charges (die charge, delivery and so on) already has a gap above
  its first charge, so the charges print apart from the goods. Untick it to close the gap.
- Gaps are layout only: they change no price or total, the accounting export or credit notes.
  Once the invoice is issued its gaps are fixed.
- A credit note can't be edited: void it and raise another.

## Related

- [Which correction?](which-correction.md)
