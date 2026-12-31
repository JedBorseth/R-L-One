---
title: Put an account on stop, or lift it
summary: Set a customer's credit status (Clear, Refer, Over limit, Pro forma, New / closed, On stop) and what each one does to orders and shipments.
screens: ["/customers", "/customers/$code"]
roles: [sales, accounts, manager, admin]
---

# Put an account on stop, or lift it

An account's **credit status** tells everyone how it stands with credit control. **On
stop** blocks new orders and shipments; **Pro forma** holds shipments until the order is paid for.

## Where

Sales → Customers → the account → **Edit** → **Credit, tax and trading** → **Credit status**.
Changing it, the prepaid orders, the credit limit or the payment terms needs `credit.edit`
(Accounts, Manager, Admin). Everyone else who can edit customers sees them greyed out: ask Accounts.

## Steps

1. Open the account and press **Edit**.
2. Under **Credit, tax and trading**, pick the **Credit status**. Set the **Credit limit** too if
   it has changed.
3. Press **Save**.

To lift a stop, set the status back to **Clear** (or whatever applies) the same way.

## What each status means

| Status | Meaning | What RL One does |
| --- | --- | --- |
| Clear | Trading normally | Nothing. |
| Refer | Check with accounts before accepting orders | Shown in order entry; does not block. |
| Over limit | Balance is over the credit limit | Shown in order entry; does not block. |
| Pro forma | Pays before goods are shipped | Orders are taken but can't ship until a [payment is recorded](orders-paid-before-shipping.md): every order, or the first few. |
| New / closed | No credit account open | Shown; does not block. |
| On stop | Orders and shipping are refused | New orders, added lines and shipments are refused. |

## Letting one order or shipment through

When an account on stop must have one order or one shipment, someone with `credit.override`
(Accounts, Manager, Admin) adds a **credit override** in Finance → **Credit overrides**: the
customer, **Lets through** One order or One shipment, and a **Reason**. The next order or
shipment uses it up and is recorded with it. Order entry says when an override is waiting. See
[Credit overrides](../despatch-finance/credit-overrides.md).

## Good to know

- The Customers list's **Credit attention** figure counts accounts on stop, over limit or on
  Refer; use the **Credit** filter to find them. An account on stop has an **On stop** tag by its
  name in the list.
- An order already entered is not cancelled when the account goes on stop, but nothing on it
  can be shipped until the stop is lifted or an override is given. Its jobs say **Customer on stop** on
  the job page and on the planning cards, so nobody makes boxes that can't go out.
- A customer request for a repeat order can't be turned into an order while the account is on
  stop ([Handle a customer request](handle-a-customer-request.md)).
- Payment terms and the credit limit are shown on the record and in order entry; RL One holds no
  account balance (that stays in the accounting system).

## Coming from the old system

The credit status is the one on Customer Details (`SLPm010`, and `PCKm008`). Override Credit
Check (`PCKs017`) kept a standing, password-protected override per customer; RL One's override
lets one order or one despatch through and keeps who gave it and why
([departures](../../../../docs/departures.md), "A credit override lets one order or one
despatch through").

## Related

- [Orders paid for before they ship](orders-paid-before-shipping.md)
- [Edit a customer's details](edit-a-customer.md)
- [Enter a sales order](enter-a-sales-order.md)
