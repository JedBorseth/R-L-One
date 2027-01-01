---
title: Suppliers
summary: The supplier list and a supplier's page: open POs, on-time deliveries, contacts, addresses, board and product prices.
screens: ["/suppliers", "/suppliers/$code"]
roles: [purchasing, manager, admin, accounts, estimating, sales, production, readonly]
---

# Suppliers

Every board mill, sundry supplier and outwork contractor RL buys from, with what is on order
with each.

## Where

Purchasing → **Suppliers**. Needs `purchasing.view` (every role but Shop floor, Driver and Outside
designer).

## The list

- Tiles: **Active suppliers** (and how many are outwork contractors), **Open purchase orders**,
  and **Value on order** (costs only), in Canadian dollars at each PO's exchange rate. It says
  how many foreign POs have no rate entered and are left out.
  [Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds them
  away.
- Columns: **Code**, **Name**, **Type** (Supplier or Outworker), **Phone** ("incomplete" when its last digits are
  missing: the old system kept 12 characters), **Email**,
  **Currency**, **Open POs**, **On order (C$)** (costs only), **Status**.
- It opens on **Active** suppliers; clear the Status filter to see inactive ones too.
- Search by code or name. **Export CSV** downloads the list as shown.
- Click a row to open the supplier.

## A supplier's page

The header shows the name, code, whether it is a supplier or outwork contractor, and Active or
Inactive. Buttons: **Email** (when it has an email address) and **Edit**.

Across the top: **Open POs**, **On order** (costs only), **Overdue lines** and **Last ordered**.

**On-time deliveries** covers last month and this month so far: the share of PO lines on time,
**Lines received**, **Avg days late** (when late) and **Avg days to deliver** (from ordering to the
last delivery). A line counts on its last delivery, once it is all in, and an overdue one counts as
late. The dashboard's **Supplier on-time** panel compares every supplier
([how lines count](../general/dashboard-panels.md#supplier-on-time)).

Tabs:

- **Purchase orders**: every PO with the supplier, newest first. Click one to open it.
- **Contacts** and **Addresses**: see [contacts and addresses](supplier-contacts-and-addresses.md).
- **Board prices** and **Product prices** (costs only): see [supplier prices](supplier-prices.md).
- **Documents** ([files](../general/files-on-records.md)), **Comments**, **History** (every change
  to the record) and **Notes**.

A tab with something in it is tinted and shows how many; see
[A record's tabs](../general/record-tabs.md).

The **Details** panel on the right lists phone, fax, email, **PO email**, currency, tax code,
**Buyer**, **Home or import**, **Default nominal**, **Payment terms**, main contact, and **Board orders**: the
board minimum in MSF, the small-order premium under it (when known; costs only), and the shipping tolerance
(for example "5 MSF minimum, ships ±10%"), with its board lead time and "price breaks on the
whole order" when set; and **Stock sheet cover**: the weeks of usage stock sheet orders aim for
and the most to hold (for example "Order 4 weeks, at most 8").

## Good to know

- The supplier's **shipping tolerance** is what goods in holds deliveries to, and its board
  minimum is what [Board to order](board-to-order.md) warns about.
- Outwork contractors are suppliers too: outwork POs are raised from the job (see the
  [production area](../production/README.md)).

## Coming from the old system

Replaces Supplier Details (`POPm004`) and P/O Supplier Performance (`PCKp018`, a printed report). Buyers are a code list on Setup › Code tables, not a
separate table, and are not tied to a login.

## Related

- [Add or edit a supplier](add-a-supplier.md)
- [Purchase orders](purchase-orders.md)
