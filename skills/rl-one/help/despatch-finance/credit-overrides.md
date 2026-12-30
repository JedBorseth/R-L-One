---
title: Override credit for an account on stop
summary: Let one order or one shipment through for a customer on stop, with a reason, and see who let what through.
screens: ["/finance/credit-overrides"]
roles: [accounts, manager, admin, sales, readonly]
---

# Override credit for an account on stop

An account **on stop** can't take an order or a shipment. When accounts agree to let one
through (the customer has paid, say), they add an override.

## Where

Finance → **Credit overrides**. Anyone with `sales.view` can see the list; adding or
cancelling needs `credit.override` (Accounts, Manager, Admin).

## Steps

1. Click **Add override**.
2. **Customer**: choose the account; type part of its name or its code (ZZACME) to find it.
3. **Lets through**: **One order** or **One shipment**.
4. **Reason**: why ("Cheque received, clears next week").
5. Click **Add override**. RL One says "Override added for ZZACME".
6. Tell sales or shipping they can go ahead.

## What happens

- The next order for the customer (and lines later added to it), or the next shipment, uses it
  up. A manual invoice that ships goods (not **Invoice only**) counts as a shipment, and **Let
  through** shows its invoice number. Order entry and the Create BOL dialog say "… is on stop: a credit override lets this
  shipment through" with who gave it and why.
- The list keeps who gave it, why, when, and the order, BOL or manual invoice it let through
  (**Let through**); click the number to open it.

## The list

Columns: Code, Customer, Credit (its status), For (One order or One shipment), Reason, Given by,
Given (when), Status (**Open**, **Used**, **Cancelled**), Let through, Cancelled (when) and
Cancelled by.

To withdraw an unused one, cancel it ("Cancel override"); it stays listed as cancelled.

## Good to know

- One unused override of each kind per customer at a time.
- On the Shipping screen an on-stop account's lines can't be ticked until there is a shipment
  override. Then they can, and **Let through by …** beside the customer says who gave it. One
  shipment uses it up. A draft note can't be saved for an account on stop.
- Only the keyed **On stop** status is checked; balances against credit limits are not.
- Putting an account on or off stop is done on the customer, by Accounts, Manager or Admin
  (`credit.edit`; [put an account on stop](../sales/put-an-account-on-stop.md)).

## Coming from the old system

Replaces Override Credit Check (`PCKs017`), whose overrides stayed until deleted.

## Related

- [Ship order lines](despatch-order-lines.md)
