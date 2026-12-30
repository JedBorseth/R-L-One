---
title: Raise a credit on account
summary: Credit a customer with no invoice in RL One, such as for an old system invoice or goodwill, with typed lines and a reason.
screens: ["/invoices"]
roles: [accounts, manager, admin]
---

# Raise a credit on account

A credit note for a customer rather than for an invoice in RL One: for an invoice from the old
system, or a goodwill credit. **Nothing checks it against what was billed.** If the invoice is in
RL One, open it and use [Raise credit note](raise-a-credit-note.md), which does check.

## Where

Delivery and invoicing → **Invoices** → **New credit on account**, or ⌘K and "New credit on
account". Needs `invoices.credit` (Accounts, Manager, Admin).

## Steps

1. Pick the **Customer** (say ZZACME). Their tax code and currency apply.
2. **Credit date** starts as today. **Old invoice no.** is optional: the old system's number, as a
   reference only.
3. On each line, type the **Description**, **Quantity**, **Price** and **Per**. Change the **Tax**
   code or income **Account** if the customer's or the default is wrong. **Add line** for more.
4. Type the **Reason**. It prints on the credit note.
5. **Credit reference** and **Customer PO** are optional.
6. Check Goods, Tax and **Credit total**, then click **Raise credit note**.

RL One says "Credit note … raised … It waits for accounting to issue." and opens it. It is
**To issue**: [issue and post it](issue-and-post-invoices.md) like any other.

## Good to know

- It says it is on account and not checked against an invoice, on its page and in the
  [export file](invoice-export.md), where **On Account** is Y and **Old Invoice No** is what you
  typed.
- It moves no stock. Goods that come back need a stock adjustment, or a
  [return](record-a-customer-return.md) if they went on a BOL in RL One.
- A US$ customer is credited in US dollars, at today's rate.
- Amounts are typed as positive: the credit note counts them as money off.
- Until it is posted it can be [voided](void-an-invoice.md), and once issued
  [amended](amend-an-issued-invoice.md).

## Coming from the old system

Replaces Create Manual Credit (`PCKt013`) for credits with no invoice in RL One.

## Related

- [Which correction?](which-correction.md)
