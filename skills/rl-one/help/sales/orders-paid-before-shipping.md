---
title: Orders paid for before they ship
summary: Set how many of a customer's orders are prepaid, record the payment on the order, and let it ship.
screens: ["/orders/$orderNo", "/customers/$code", "/orders"]
roles: [accounts, manager, admin, sales, orderdesk, warehouse]
---

# Orders paid for before they ship

A customer on credit status **Pro forma** pays before the goods leave. RL One takes the order and
makes it, but no BOL can be made until a payment is recorded on the order.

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
3. Enter the **Amount**, the day it was **Received on**, and the **Reference** if there is one.
4. Click **Record payment**. The order can ship.

Any amount lets it ship, so check it covers what was agreed. To let an order ship with no payment, enter
0 and say why in **Note**.

**Paid before shipping** on the order lists the payments. **Remove** takes one off, with a reason; if
no other is recorded, what is left to ship waits again.

## Who sees what

- **New order** says the next order can't ship until its payment is recorded.
- The order, the order list and [Shipping](../despatch-finance/despatch-screen.md) show **To be paid**.
- Create BOL says which order is waiting. You can still **Save as draft** to get it ready.

## Good to know

- Recording a payment here posts nothing to QuickBooks: enter it there as usual.
- Payment amounts show only to staff who see prices.

## Coming from the old system

The old system has a Proforma credit status and a pro forma invoice to approve (`PCKt021`), which RL never
switched on. RL One has no pro forma invoice; it holds the shipment.

## Related

- [Put an account on stop, or lift it](put-an-account-on-stop.md)
- [Credit overrides](../despatch-finance/credit-overrides.md)
