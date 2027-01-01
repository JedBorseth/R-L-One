---
title: Add or edit a supplier
summary: Set up a new supplier or outwork contractor, and change its details, buyer, tolerance or status.
screens: ["/suppliers", "/suppliers/$code"]
roles: [purchasing, manager, admin]
---

# Add or edit a supplier

Add a supplier before raising its first PO. Only the code, name and currency are needed; fill
in the rest later.

## Where

Purchasing → Suppliers → **New supplier**; on a supplier's page, **Edit**. Needs
`purchasing.edit` (Order desk, Purchasing, Manager, Admin).

## Steps

1. Click **New supplier**. The fields are in groups side by side: **Supplier**, **Contact and
   address** and **Board orders**. The **?** beside a title says what its fields do.
2. **Code**: 1–10 capital letters or digits, like `ZZBOARD`. It can't be changed later.
3. **Name**, **Type** (Supplier or Outworker) and **Currency**.
4. Optional: **Phone**, **Fax**, **Email**, **PO email** (where purchase orders are sent).
5. **Board orders**:
   - **Board minimum (MSF)**: the smallest board order without a premium.
   - **Small-order premium ($)**: charged per order under the minimum; blank if not known.
     Only people who see costs have this box.
   - **Shipping tolerance (±%)**: how far a delivery may be over or under before goods in
     queries it.
   - **Board lead time (days)**: from ordering board to it arriving; blank for the company's
     purchase lead time.
   - **Board price breaks count**: **Each line's area** (the default) or **The whole order's
     area**, when the supplier's breaks go by the total MSF on the PO.
   - **Stock sheets: weeks to order** (blank for 4) and **Stock sheets: most weeks** of cover
     (blank for 8): what [re-ordering stock sheets](reorder-stock-sheets.md) suggests and
     flags. A sheet size can have its own.
6. **Address** (one line per row, up to 6), **City**, **Province** (its name or two letters, like ON),
   **Postal code** and **Country** (two letters; it starts on CA, and typing a US state
   changes it to US).
   Optional: **Location on the map (for collection stops)**: paste a Google Maps link or
   "lat, lng", so a delivery trip that collects here can estimate its times.
7. Click **Create supplier**. Its page opens.

The form also has **Purchase tax code**, **Default nominal code** (the ledger account its purchases
usually go to) and **Payment terms**: fill them in now, so its first invoice has its tax, account and due
date.

When editing you also get **Status** (Active / Inactive), **Buyer** (from Setup › Code tables), **Home or
import** and **Notes**. Click **Save changes**.

## Good to know

- Making a supplier **Inactive** drops it off the default list; its POs stay.
- A country other than CA shows under the supplier's address on its page and on its printed
  POs. In Canada and the US the province or state must agree with the country: "WA is a US
  state: the country is US", and Save stays off until they do.
- For a supplier outside Canada and the US, type its country's two letters (like DE). Its
  province is then not checked against the country; it must still be two letters or blank.
  Type the country before the province: two letters that are also a state or province change
  a CA or US country to match.
- The default nominal is free text: a sundry PO line takes it when its own nominal is left blank, and
  a supplier invoice's lines start with it.
- **Payment terms** are free text too, like "Net 30" or "45 days": they fill the
  due date of its [invoices](match-a-supplier-invoice.md). "Net 30 EOM" counts from the end of the
  invoice's month. A line under the box says how RL One read them; terms with no number of days fill none.
- The tolerance is used at goods in: deliveries more than this over the order are refused, and
  lines closed more than this short are flagged to ask for the rest.

## Coming from the old system

Replaces Supplier Details (`POPm004`). The buyer is checked against the active buyer codes.

## Related

- [Suppliers](suppliers.md)
- [Contacts and addresses](supplier-contacts-and-addresses.md)
- [Supplier prices](supplier-prices.md)
