---
title: Orders paid for before they ship
summary: Set how many of a customer's orders are prepaid, record the payment on the order, see what is short after a part payment, and let it ship.
screens: ["/orders/$orderNo", "/customers/$code", "/orders"]
roles: [accounts, manager, admin, sales, orderdesk, warehouse]
---

# Orders paid for before they ship

A customer on credit status **Pro forma** pays before the goods leave. RL One takes the order and
makes it, but no BOL can be made until what was asked for is recorded as paid on the order.

What was asked for is the [deposits](../despatch-finance/deposits.md) billed on the order, when there are
any, else the whole order with its charges and tax.

## Set it on the customer

The customer → **Edit** → **Credit status**: **Pro forma** (needs `credit.edit`:
Accounts, Manager, Admin). Then **First orders paid for before shipping**: how many of their first orders this covers, 1 to 99. It starts at 2, which is what
new customers prepay (an Admin can change that on [Company details](../general/company-details.md)). Empty
it for every order. After those, orders ship on account by themselves; you don't have to change the status.

Cancelled orders don't count. Set the status to **Clear** to let everything ship.

## Record the payment

1. Find the order: **Orders waiting for payment** under
   [Waiting on you](../general/waiting-on-you.md), or Sales orders → **Price check** → **Waiting for
   payment**.
2. On the order, click **Record payment** (needs `credit.override`: Accounts, Manager, Admin).
3. **Amount** starts at what is due. Change it to what came in, and enter the day it was **Received on**
   and the **Reference** if there is one.
4. Click **Record payment**. Once it is all paid, the order can ship.

A part payment leaves the order held. The order then says **Part paid**, with what came in and what is
short, and [Shipping](../despatch-finance/despatch-screen.md) shows **Part paid** instead of **To be paid**.

**Paid before shipping** on the order lists the payments. **Remove** takes one off, with a reason; if
the others don't cover what was asked, what is left to ship waits again.

## Let it ship before it is all paid

In **Record payment**, enter what came in (0 for nothing), tick **Let it ship anyway**, and say why in
**Note**. Click **Record and let it ship**. The payment keeps your name and the reason, and shows "Let it
ship anyway" on the order.

## Who sees what

- **New order** says the next order can't ship until its payment is recorded.
- The order, the order list and [Shipping](../despatch-finance/despatch-screen.md) show **To be paid** or
  **Part paid**.
- Create BOL says which order is waiting. You can still **Save as draft** to get it ready.

## Good to know

- Cancelling an order that was paid for, or had a deposit billed, says what is owed back
  ([Cancel an order](cancel-an-order.md)).
- Recording a payment here posts nothing to QuickBooks: enter it there as usual.
- Payment amounts show only to staff who see prices.

## Coming from the old system

The old system has a Proforma credit status and a pro forma invoice to approve (`PCKt021`), which RL never
switched on. RL One has no pro forma invoice; it holds the shipment.

## Related

- [Put an account on stop, or lift it](put-an-account-on-stop.md)
- [Credit overrides](../despatch-finance/credit-overrides.md)
