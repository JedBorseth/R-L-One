---
title: Customer pallets
summary: Empty pallets drivers collected that accounts still has to credit, and each customer's pallets billed, collected and credited.
screens: ["/finance/pallets"]
roles: [accounts, manager, admin, sales, readonly]
---

# Customer pallets

Pallets are billed when they ship and credited when they come back. This page keeps every collection of
empty pallets, with the credit due, until accounts says what was done about it.

## Where

Finance → **Customer pallets**, or **Collected pallets to credit** under
[Waiting on you](../general/waiting-on-you.md). Seeing it needs `invoicing.view`; dealing with a
collection needs `invoices.credit` (Accounts, Manager, Admin).

## Deal with a collection

**Pallets collected** lists the ones still waiting: when, the BOL, the customer, how many, the sizes and
the **Credit due**, such as "3 at $12.00 from invoice 100123".

1. Click **Deal with it…** on the row to see what to credit.
2. If a credit is due, open the invoice it names and [raise a credit note](raise-a-credit-note.md) for that
   many pallets.
3. Back here, choose **They are on a credit note** and type its number, or **No credit is due** and say
   why. With nothing due, that is chosen and filled in for you.
4. Click **Save**.

It leaves the list. **Show** → **Dealt with** lists it with its credit note or reason, and **Put
back** undoes it.

## Which pallets earn a credit

A pallet earns back the price it was billed at, up to the number billed to that customer and not
credited yet. The oldest billed are credited first. Pallets past that number, and pallets never billed
(the customer's own, or free ones), earn nothing.

RL One only says what is due. It never raises the credit note. When a credit comes from two invoices,
raise one on each and type either number.

## Balance by customer

| Column | Meaning |
| --- | --- |
| Billed | Pallets charged on invoices, manual ones too. |
| Collected | Pallets drivers brought back, counted on BOLs. |
| Credited | Pallets on credit notes. |
| Waiting | Collected and not dealt with yet. |

Pick a **Customer** to see one account.

## Good to know

- Pallets are counted by the driver at the door, or by the office on
  [Record delivery](record-delivery-from-the-office.md).
- If the count is corrected afterwards, or the credit note is voided, the collection comes back on the
  list.
- A [cancelled BOL](cancel-a-bol.md)'s pallets leave the list: nothing is due for them.
- The pallets themselves go into [Empty pallets](../purchasing-stock/empty-pallets.md) at no cost.

## Coming from the old system

New: the old system keeps no count of pallets customers give back.

## Related

- [Raise a credit note](raise-a-credit-note.md)
- [Empty pallets](../purchasing-stock/empty-pallets.md)
