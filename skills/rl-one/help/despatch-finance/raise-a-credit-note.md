---
title: Raise a credit note
summary: Credit some or all of an issued or posted invoice, by quantity, by percentage, as a price credit or tax only, never more than was invoiced.
screens: ["/invoices/$invoiceNo", "/invoices"]
roles: [accounts, manager, admin]
words: [credit note, credit an invoice, refund]
---

# Raise a credit note

A credit note takes money off what the customer owes, against an invoice already issued or
posted. For an invoice from the old system, or a goodwill credit, raise a
[credit on account](credit-on-account.md) instead.

## Where

The invoice → **Raise credit note**. Shown on an **Issued** or **Posted** invoice or manual
invoice. Needs `invoices.credit` (Accounts, Manager, Admin).

## Steps

1. Open the invoice (say 500456 for ZZACME) and click **Raise credit note**.
2. Under **Lines to credit**, each line shows **Invoiced** and **Left to credit**. Enter a
   **Credit** quantity on the lines to credit, or click **Credit everything left**.
3. **Price to take off**: leave blank to credit at the invoiced price. For an overcharge, type how much
   too high the price was, not the right price: billed at 2.50 and agreed at 2.25, type 0.25. The box
   says what price that leaves. It credits that quantity at that amount (a **price credit**), kept to 3
   decimals and per the same unit as the invoice line.
4. **Credit reference** (optional), **Customer PO** (starts as the invoice's), **Reason**
   (printed on the credit note, e.g. "200 cartons damaged in transit") and **Credit date**.
   The credit can't be dated before the invoice, as it would count in an earlier tax period than the
   sale, or in a [closed month](close-a-period.md#after-it-is-closed).
   After a short delivery whose lines were counted, the quantity that didn't arrive and the reason are
   filled in already: check them.
5. When you credit a quantity of an item, answer **Did the goods come back?** (see below).
6. Check Goods, Tax and **Credit total**, then click **Raise credit note**. They show a dash, and say
   why, while a number can't be used: the box says the most it takes, and **Raise credit note** is off
   until it is put right.
7. RL One says "Credit note … raised … It waits for accounting to issue." and opens it.

The credit note is **To issue**; [issue and post it](issue-and-post-invoices.md) like an
invoice. It is listed under **Credit notes against this invoice**.

## Did the goods come back?

Asked whenever a quantity of an item is credited, and kept on the credit note as **Goods back**:

- **Not returned**: the customer has them, or they were lost.
- **Back in stock**: each credited item goes on a new pallet in the warehouse, at what it
  cost when it shipped.
- **Returned and scrapped**: they came back and were thrown out. No stock is added.

For goods back from a BOL, [record a return](record-a-customer-return.md) on the BOL instead: it can
also reopen the order line, and raises the credit note for you. That credit note reads "On a return
against its BOL". Goods [billed ahead](raise-a-manual-invoice.md#invoice-from-an-open-order) never
went with the invoice, so nothing is asked about them.

No more can come back than the BOL shipped, counting returns and credit notes together. When a return
on the BOL still waits for its credit, this window names it: credit it from there. Until then the
credit note can't say its goods came back too, as they are most likely the same boxes.

## A percentage

For an allowance, such as 10% off for late goods.

1. Click **Raise credit note**, then **Percentage**.
2. Type the percentage in **Credit … % of every line**. It fills every line; change or clear any of
   them.
3. Give the **Reason** and click **Raise credit note**.

Each line credits that share of what it billed, to the cent, up to what is left, and prints "(10%
credited)". The goods stay billed and their quantity can still be credited later.

## Tax only

For tax charged by mistake, such as PST to a customer who is exempt. The goods stay billed.

1. Click **Raise credit note**, then **Tax only** (shown when the invoice has tax).
2. With more than one tax, pick which in **Tax to credit**: **PST** alone, say, or **All the tax**.
3. Enter **Credit tax** on each line, up to **Left to credit**, or click **Credit everything left**.
4. Give the **Reason** and click **Raise credit note**.

The lines read "Tax only" with the tax they credit. Goods credited later on the same line take only
the tax that is left, and their credit note prints the amount that tax is charged on, which is then
less than the goods credited.

## The wrong customer was billed

1. On the invoice, click **Raise credit note**, then **Credit everything left**, and raise it.
2. On the credit note, click **Bill another customer**. A new manual invoice opens with the lines the
   credit note credits: description, quantity, price and account.
3. Pick the **Customer** who should have been billed. Their tax, terms and currency apply. If they are
   billed in another currency the prices are not converted, and a warning says to check each one.
4. Check the lines and click **Create invoice**. The credit note and the new invoice then name each
   other.

It needs `invoicing.edit` and `prices.view` as well. The new invoice's lines have no item or order
number: those belong to the wrong customer.

## Good to know

- You can't credit more than was invoiced, or more value than is left to credit.
- Raised a new invoice in place of the one you credited? Open the credit note, click **Replaced by**
  and type the new invoice's number. Each then shows the other. If the new invoice is for another
  customer, tick **The wrong customer was billed** too.
- Tax is worked out on the credit note's total, for each tax, as on an invoice. The last credit of a
  line takes exactly the tax that is left of it.
- **Less deposit** lines can't be credited: credit the goods, and what is left of the deposit on its
  [own invoice](deposits.md).
- A pending invoice can't be credited: [correct it](correct-a-pending-invoice.md), its quantities too, void the
  manual invoice, or [cancel the BOL](cancel-a-bol.md).
- A credit note can't be credited. While **To issue** it isn't edited either: void it and raise
  another. Once **Issued** it can be [amended](amend-an-issued-invoice.md#an-issued-credit-note) or
  [voided](void-an-invoice.md) until it is posted.
- A credit note is in its invoice's currency, at its rate: a US$ invoice is credited in US
  dollars, and the dialog's amounts say USD ([Orders in US dollars](../sales/orders-in-us-dollars.md)).

## Coming from the old system

Replaces Create Manual Credit (`PCKt013`). RL One checks the credit against the invoice.

## Related

- [Which correction?](which-correction.md)
