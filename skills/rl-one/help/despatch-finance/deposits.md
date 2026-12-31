---
title: Take a deposit on an order
summary: Bill a deposit on an open order by percentage or amount, have its invoices take it off, and carry over or credit what is left.
screens: ["/orders/$orderNo", "/invoices/$invoiceNo"]
roles: [accounts, manager, admin]
---

# Take a deposit on an order

A deposit is billed before the goods ship. The order's own invoices then bill what really ships,
and take the deposit off.

## Where

The order → **Deposits** (beside **Charges**). Seeing it needs `invoicing.view`; raising or moving
one needs `invoicing.edit` (Order desk, Accounts, Manager, Admin).

## Raise one

1. Open the order (say 300052 for ZZACME) and click **New deposit**.
2. Pick **Percentage** (30% of the order's lines and charges) or **Amount**. Both are before tax.
3. **Income account** starts at the one set for [deposits](#the-account-deposits-go-to). Leave it.
4. Click **Raise deposit invoice**. It is a manual invoice that waits **To issue**:
   [issue it](issue-and-post-invoices.md) and send it to the customer.

It can't be more than the order has left to invoice, less deposits not used yet. It is **Due on
receipt**, whatever the customer's terms, and prints no "Shipped to".

## The account deposits go to

A deposit is money you owe the customer until the goods ship, so it belongs in your **customer
deposits** account (a liability), not in sales. Accounting sets this once: Setup → Code tables →
**Income accounts**, add that account, then under **What goes to each account** pick it beside
**Deposits** ([Income accounts](income-accounts-and-charge-items.md)). Until then deposits go to the
default account.

The **Less deposit** line on the order's invoices goes to the account the deposit went to, so it
comes back to nothing once the deposit is used up.

## What happens when the goods ship

Each BOL's invoice, and any manual invoice that bills the order's lines, bills its goods in full
and has a line **Less deposit, invoice 500123** under them, with its tax. The first invoices take
it until it is used up, never below nothing: a 600.00 deposit on a 400.00 shipment takes 400.00
now and 200.00 off the next one.

**New manual invoice** shows what the deposit will take off before you create it. Issue the deposit
before the invoices that take it off, or with them: a **Deposit warning** says when it is still
**To issue**.

**Deposits** on the order shows what was taken off, what is left on each, and **Left to take off**.
The deposit's own [invoice page](invoice-page.md) names the invoices that took it.

## What is left over

When the order ships for less, or is cancelled, part of the deposit has nothing to come off. It is
then listed under **Billed, not shipped** on **Invoices** and on the order. Either:

- **Move** (beside the deposit on the order): type another open order of the same customer, in the
  same currency. That order's invoices take off what is left.
- **Credit the difference**: opens a [credit note](raise-a-credit-note.md) for what is left. Issue
  the deposit first if it is still **To issue**.

## Good to know

- An invoice **To issue** has its deduction worked out again when you edit it. The deduction itself
  can't be edited, amended or credited.
- Cancelling a BOL gives its share of the deposit back to the order.
- A deposit's invoice bills nothing else, so its **Edit** has no **Add charge**: put a forgotten
  charge on another invoice of the order.
- A deposit that an invoice has taken off can't be voided, and its amount and tax can't be changed.
- The deposit is taxed like the order's own invoices: at the delivery address's code, else its
  province's ([Tax by province](../general/tax-by-province.md)), else the customer's.
- RL One has no pro forma invoice: send the deposit invoice instead.
- Raising a deposit doesn't say it was paid. For a customer who pays before shipping, also record the
  payment: once the deposits billed are paid, the order can ship ([Orders paid before shipping](../sales/orders-paid-before-shipping.md)).

## Coming from the old system

The old system has no deposits. They were billed on a manual invoice (`PCKt007`) and taken off by
hand.

## Related

- [Create a manual invoice](raise-a-manual-invoice.md)
- [A sales order](../sales/sales-order-record.md)
