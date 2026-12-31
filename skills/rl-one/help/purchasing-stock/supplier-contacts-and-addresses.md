---
title: Supplier contacts and addresses
summary: Add the people you deal with at a supplier, who gets remittances, and its order or collection addresses.
screens: ["/suppliers/$code"]
roles: [purchasing, manager, admin]
---

# Supplier contacts and addresses

## Where

A supplier's page → **Contacts** or **Addresses** tab. Anyone with `purchasing.view` sees them;
adding and editing needs `purchasing.edit`.

## Contacts

1. On the Contacts tab click **Add contact**.
2. Fill in **First name**, **Last name**, and any of **Salutation**, **Job title**, **Contact
   code** (up to 6 characters), **Phone**, **Mobile**, **Fax**, **Email**, **Notes**.
3. Tick **Main contact** to make this person the main one; it replaces the current main contact.
4. Tick **Remittances** for whoever is told when we pay them, often someone in their accounts
   office rather than the main contact. More than one can be ticked; each is marked in the list.
5. Tick **Gets purchase orders** for whoever POs are emailed to. They are filled in when you
   [email a PO](send-a-purchase-order.md); with nobody ticked it is the supplier's **PO email**.
   **Gets quote requests** does the same for
   [supplier quote requests](supplier-quote-requests.md).
6. Save. Contacts are listed a row each; use the **⋯** menu at the end of a row to edit or remove one.

## Addresses

Order or collection addresses are only needed when POs should go somewhere other than the
supplier's main address.

1. On the Addresses tab click **Add address**.
2. Give it a **Name**, **Address**, **City**, **Province** (its name or two letters), **Postal code**, **Country** (two
   letters; it starts on the supplier's own country, a US state or Canadian province changes
   it to match, and a state with the wrong one of the two is refused; outside Canada and the
   US the province is not checked against the country) and **Phone**, and
   optionally its **Location on the map** (a Google Maps link or "lat, lng") for
   [collection stops](../despatch-finance/collection-stops.md).
3. Save. Each address gets a number.
4. When raising a PO, pick it under **Order address**.

## Good to know

- An address no PO uses can be deleted. One a PO names can only be made inactive (untick
  **Active**): it stays on file, marked out of use, so the PO still reads true.

- An address without a location is not on the map, even when the supplier itself is: set it
  on the address for a collection stop there to get a time.

## Related

- [Add or edit a supplier](add-a-supplier.md)
- [Raise a purchase order](raise-a-purchase-order.md)
