---
title: Add a customer or prospect
summary: Open a new trading account or prospect with its code, name, rep, buyer, tax code, currency, billing address and where its goods ship.
screens: ["/customers"]
roles: [sales, manager, admin]
---

# Add a customer or prospect

Open an account for a new company. Make it a **prospect** while you are quoting it and it has not
ordered yet; make it a **customer** when it is ready to trade.

## Where

Sales → Customers → **New customer**. Needs `sales.edit` (Sales / CSR, Order desk, Quoting,
Accounts, Manager, Admin).

## Steps

1. **Code**: 1 to 10 letters or digits, such as `ZZACME`. It is typed in capitals; spaces and
   other characters are dropped. Pick it carefully: it is how the account is known everywhere.
2. **Name**: the company's name.
3. **Type**: Customer or Prospect. A prospect also asks for its **Stage** in the sales pipeline,
   which starts as Lead.
4. **Rep**: the salesperson who looks after it, or "No rep". If you are a rep yourself (Setup →
   Users and roles → **Preferences**), it starts as you.
5. **Company phone** and **Company email**: the company's own, such as its switchboard and
   office address. Optional.
6. **Tax code**: required for a customer, optional for a prospect. Pick a zero-rated code for an
   exempt customer. Once picked, the hint under it names the code invoices are taxed at.
7. **Currency**: starts as CAD. Pick USD for a customer billed in US dollars: its orders and
   invoices are then in US dollars ([Orders in US dollars](orders-in-us-dollars.md)). Picking
   USD sets the **Country** to US unless the province says Canada. A customer in the United States
   left on CAD has a hint under it: some do buy in Canadian dollars, so nothing changes by itself.
8. **Buyer**: who orders from us, with **Buyer's name**, **Buyer's email** and **Buyer's
   phone**. Optional, but an email or phone needs a name with it. They are saved as the
   account's first [contact](customer-contacts.md), job title Buyer.
9. **Billing address (bill-to)**: street (one line per row, up to 4), City, **Province / state** (type
   its name or two letters, or pick it from the list; the full name shows under the box), **Country** and **Billing postcode**. A US state (WA, NY…) sets the country to US;
   a state with the wrong country is refused. Until you pick a tax code yourself, it follows the
   province or country: the code [Tax by province](../general/tax-by-province.md) has for it. Invoices and quotes are addressed here. All optional.
10. **Ships to the billing address** is ticked: the goods go to the billing address. If they go
    somewhere else (a warehouse, a plant), untick it and fill in the **Ship-to address**: Site
    or consignee name (left empty, the company's name), street, City, Province and **Ship-to
    postcode**. It needs at least a street or a postcode.
11. Press **Add customer**. The new account's record opens.

Then fill in the rest from **Edit** on the record: delivery terms, item letters and so on. See
[Edit a customer's details](edit-a-customer.md). Accounts set the credit status and limit and
the payment terms there.
Add anything the customer wants on every order under **Standing instructions** on the record.

## Good to know

- **The buyer is ready to pick.** As a contact they are offered on the account's quotes (and then
  named on the customer's copy), on its items and in the contact log. The last word of the name
  is saved as the last name; correct it on the **Contacts** tab if that is wrong.
- **Which address is used for shipping.** A ship-to entered here is saved as the customer's
  delivery address #1 and made the **default**: new orders and quotes ship there and freight is
  priced to its postcode. With no default delivery address, everything ships to the billing
  address. The record shows **Bill to** and **Default ship to** side by side. See
  [Manage delivery addresses](delivery-addresses.md) to add more sites, change the default or
  say who to ask for at each one.

- "That account code is already taken" means another account (customer or prospect) has the
  code. Pick another.
- A customer with no tax code can take orders, but its invoices can't be issued until one is
  set. If no tax codes are set up at all, Setup → Code tables needs them first.
- A prospect becomes a customer through **Convert to customer**, not by editing its Type. See
  [Convert a prospect](convert-a-prospect.md).
- New accounts start with credit status **Clear**. Accounts change it on the record's **Edit**,
  under Credit, tax and trading ([Put an account on stop](put-an-account-on-stop.md)).

## Coming from the old system

Replaces adding an account in Customer Details (`SLPm010`) and Prospect Details (`PCKm006`). There
is no sales coordinator: the account's rep is the person who looks after it.

## Related

- [Customers](customers.md)
- [Add and edit contacts](customer-contacts.md)
- [Manage delivery addresses](delivery-addresses.md)
