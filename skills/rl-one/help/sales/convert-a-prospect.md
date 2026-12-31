---
title: Convert a prospect to a customer
summary: Record the new customer form and credit application, then turn a prospect into a trading customer when its first purchase order arrives.
screens: ["/customers/$code", "/orders/new"]
roles: [sales, manager, admin]
---

# Convert a prospect to a customer

A prospect becomes a customer when its first purchase order arrives. Usually the new customer
form and the credit application have come in by then; RL One records when each did.

## Where

Sales → Customers → the prospect. The **Account opening** panel is on the **Details** tab; **Convert
to customer** is at the top. Needs `sales.edit` (Sales / CSR, Order desk, Quoting, Accounts,
Manager, Admin).

## Record the paperwork

1. In **Account opening**, press **Mark received** beside **New customer form**.
2. Set **Received on** (today by default) and press **Record**. Your name is kept with it.
3. Do the same for **Credit application**.

A wrong entry can be taken back with **Clear** beside it.

## Convert

1. Press **Convert to customer**.
2. Check the two checks at the top. If either is missing, a warning says so: tick **Convert
   without them** to go ahead anyway.
3. Check the **Tax code** (required) and the **Currency**. The tax code starts on the usual one for
   the prospect's province; pick it yourself when there is no province on file. While **Convert**
   can't be pressed, a line beside it says what is still needed.
4. **New account code (optional)**: leave empty to keep the prospect's code, or type a new one.
5. Press **Convert**. "… is now a customer" confirms it.

## Good to know

- Contacts, items, quotes and settings stay with the account, under the new code if you gave one.
- An account converted without both checks says **Converted without all checks** in its
  Account opening panel (**Details** tab), with who converted it and when.
- You can also convert while entering the prospect's first order: order entry says "Convert the
  prospect to a customer before saving its first order" and offers the same **Convert to
  customer** button. Converting a quote with an order offers it too.
- A prospect can't be ordered for until it is converted.
- Converting clears the prospect's pipeline **Stage**: a customer is out of the pipeline.
- Home or export, cash account and apply delivery charge carry over.

## Coming from the old system

The old system's "Convert To a Live Customer" (`PCKm006`) checks nothing and keeps no record of the
form or credit application. RL One records both and warns when one is missing
([departures](../../../../docs/departures.md), "Prospects become customers at their
first purchase order").

## Related

- [Add a customer or prospect](add-a-customer.md)
- [Enter a sales order](enter-a-sales-order.md)
