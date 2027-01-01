---
title: Tax by province
summary: Set the sales tax code goods take when they are delivered to another province, the United States or another country, and what overrides it.
screens: ["/setup/tax-by-province"]
roles: [admin, manager, sales, estimating, production, purchasing, accounts, readonly]
---

# Tax by province

One row for each province and territory, one for the **United States** (every state) and one for
**Other countries**, each with the tax code goods delivered there take. RL One uses it when an
invoice is raised, so nobody has to pick a code for each delivery address.

## Where

Setup → Company and access → **Tax by province**. Anyone who can view setup can look; Admin and
Manager can change it.

## Change a province's code

1. In its **Tax code** box, pick the code. The codes come from Setup → **Code tables** → Tax codes.
2. Change as many rows as you need. **Discard** puts them back.
3. Press **Save**.

**Not set** means there is no code for that province: goods sent there are taxed at the customer's
own code, and the address and the pending invoice show a **Tax warning** so somebody checks. New
Brunswick, Nova Scotia, Prince Edward Island and Newfoundland and Labrador start that way, because
there was no 15% HST code. To set one, add the tax code in Setup → Code tables, then pick it here.

## When it is used

Only for goods going to **another** province than the customer is billed in, to an address whose own
tax code is **By province**. These come first:

- the delivery address's own tax code;
- the customer's code, for goods delivered in its own province;
- the customer's 0% code, for an exempt customer's goods anywhere in its own country.

A new customer's own tax code starts as the code here for its province or country
([Add a customer](../sales/add-a-customer.md)).

## When a customer's code doesn't match

A customer's own code is used in its own province even when it is not the one here. So that a wrong one
is seen, a **Tax warning** shows on the customer, its orders, a new manual invoice and its invoices
waiting to issue when the code charges another tax than this table's, has no rate, or is missing.
Nothing is changed for you. A code that only leaves off PST is a note beside the customer's **Tax code**
instead, since that is right for a PST-exempt customer. To list them all, filter
[Customers](../sales/customers.md) by **Tax to check**.

The full order is in
[Which tax code is used](../sales/delivery-addresses.md#which-tax-code-is-used).

## Good to know

- A change applies to invoices raised from then on. A pending invoice keeps the code it was raised
  with, and says so if its lines are at the customer's code and the province now has another. Change
  it with **Edit** ([Correct a pending invoice](../despatch-finance/correct-a-pending-invoice.md)).
- The rate belongs to the tax code, not the province: when a government changes a rate, change it in
  Setup → Code tables.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](record-history.md)).
- A code that has been retired shows "(retired)" and counts as not set. Pick another.
- A customer or address whose own code is retired is still taxed at it. Its page and its pending invoices
  say so, until you pick another.

## Coming from the old system

The old system taxed every invoice at the customer's code, wherever the goods went
([departures](../../../../docs/departures.md), "Tax codes come from a table by province").

## Related

- [Manage delivery addresses](../sales/delivery-addresses.md)
- [Correct a pending invoice](../despatch-finance/correct-a-pending-invoice.md)
