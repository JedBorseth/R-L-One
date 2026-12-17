---
title: Add a customer or prospect
summary: Open a new trading account or prospect with its code, name, rep, tax code, currency, billing address and where its goods ship.
screens: ["/customers"]
roles: [sales, manager, admin]
---

# Add a customer or prospect

Open an account for a new company. Make it a **prospect** while you are quoting it and it has not
ordered yet; make it a **customer** when it is ready to trade.

## Where

Sales → Customers → **New customer**. Needs `sales.edit` (Sales / CSR, Manager, Admin).

## Steps

1. **Code**: 1 to 10 letters or digits, such as `ZZACME`. It is typed in capitals; spaces and
   other characters are dropped. Pick it carefully: it is how the account is known everywhere.
2. **Name**: the company's name.
3. **Type**: Customer or Prospect.
4. **Rep**: the salesperson who looks after it, or "No rep".
5. **Sales coordinator** (when any are set up): starts as your own coordinator from your
   preferences; change it if someone else will handle the account.
6. **Phone** and **Email**: optional.
7. **Tax code**: required for a customer, optional for a prospect. Pick a zero-rated code for an
   exempt customer. Once picked, the hint under it names the code invoices are taxed at.
8. **Currency**: starts as CAD.
9. **Billing address (bill-to)**: street (one line per row, up to 4), City, Province (two
   letters) and **Billing postcode**. Invoices and quotes are addressed here. All optional.
10. **Ships to the billing address** is ticked: the goods go to the billing address. If they go
    somewhere else (a warehouse, a plant), untick it and fill in the **Ship-to address**: Site
    or consignee name (left empty, the company's name), street, City, Province and **Ship-to
    postcode**. It needs at least a street or a postcode.
11. Press **Add customer**. The new account's record opens.

Then fill in the rest from **Edit** on the record: credit status and limit, payment terms,
delivery terms, item letters and so on. See [Edit a customer's details](edit-a-customer.md).
Add anything the customer wants on every order under **Standing instructions** on the record.

## Good to know

- **Which address is used for shipping.** A ship-to entered here is saved as the customer's
  delivery address #1 and made the **default**: new orders and quotes ship there and freight is
  priced to its postcode. With no default delivery address, everything ships to the billing
  address. The record shows **Bill to** and **Default ship to** side by side. See
  [Manage delivery addresses](delivery-addresses.md) to add more sites or change the default.

- "That account code is already taken" means another account (customer or prospect) has the
  code. Pick another.
- A customer with no tax code can take orders, but its invoices can't be issued until one is
  set. If no tax codes are set up at all, Setup → Code tables needs them first.
- A prospect becomes a customer through **Convert to customer**, not by editing its Type. See
  [Convert a prospect](convert-a-prospect.md).
- New accounts start with credit status **Clear**. Change it on the record's **Edit**, under
  Credit and terms ([Put an account on stop](put-an-account-on-stop.md)).

## Coming from OrderlineBOX

Replaces adding an account in Customer Details (`SLPm010`) and Prospect Details (`PCKm006`).

## Related

- [Customers](customers.md)
- [Add and edit contacts](customer-contacts.md)
- [Manage delivery addresses](delivery-addresses.md)
