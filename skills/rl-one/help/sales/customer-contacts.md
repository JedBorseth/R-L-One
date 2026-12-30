---
title: Add and edit contacts
summary: Keep the buyers, accounts and goods-in people at a customer, mark who gets which emails, and leave someone out of mailshots.
screens: ["/customers/$code"]
roles: [sales, manager, admin]
---

# Add and edit contacts

The people you deal with at a customer: buyers, accounts payable, goods in. They are picked on a
quote, when you log a call and when an item names its contact. The buyer entered when the
customer was [added](add-a-customer.md) is the first one.

## Where

Sales → Customers → the account → **Contacts** tab. **Add contact** is at the top of the record and
on the tab. Needs `sales.edit` (Sales / CSR, Order desk, Quoting, Accounts, Manager, Admin) to add,
edit or delete.

## Add a contact

1. Press **Add contact**.
2. Fill in **Last name** (required) and any of **First name**, **Salutation** (Mr, Ms, Dr),
   **Job title**, **Position**, **Phone**, **Mobile**, **Fax**, **Email** and **Notes**.
3. Under **Emails to offer this contact for**, tick what they should get: **Invoices and credit
   notes**, **Order acknowledgements**, **Ready for pickup**, **Price increase letters**. They are filled in when someone emails
   that document. Tick several people and all of them are.
4. Tick **Leave out of mailshots** if they shouldn't get marketing.
5. Press **Add contact**. "… added" confirms it.

## Edit or delete a contact

1. On the Contacts tab, open the row's **…** menu (Contact actions).
2. **Edit** opens the same form; press **Save**.
3. **Delete** asks first. The contact is removed from the account.

## Good to know

- Only what you changed is saved, so two people can edit one contact without undoing each other.
- A contact named on an item can't be deleted. Change the item's contact first, or leave the
  contact in place.
- Who to ask for at one warehouse goes on that
  [delivery address](delivery-addresses.md), not here: it prints on the BOL.
- A **Salutation** shows in front of the contact's name on the Contacts tab, and is a column of
  the Customer contacts and Marketing campaign exports (not of "Email addresses only").
- **Invoices**, **Acknowledgements** and **Pickups** show as tags on a contact marked for them.
  Nobody is ever emailed by the tick alone: a person presses **Send email** each time.
- **No mailshots** shows as a tag on the row, and the contacts export (Reports → Exports)
  carries the flag so a mailing list can leave them out.
- Staff without `contacts.view` (Shop floor) never see contact people, phone numbers or emails.

## Coming from the old system

Replaces the contacts on Customer Details (`SLPm010`). The old system keys contacts by name; RL One
gives each its own id, so renaming a contact keeps its history.

## Related

- [Log a call, visit or email](log-customer-contact.md)
- [A customer's record](customer-record.md)
