---
title: Who sees prices, costs and contact details
summary: Selling prices, costs and customer contact details are each hidden from roles that don't need them, on screens, exports, History, prints and Claude.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly, driver]
---

# Who sees prices, costs and contact details

Some information is hidden from people who don't need them. Where you can't see
them, the field is blank or left out, everywhere: screens, lists, CSV exports, History,
printed documents and Claude.

| | Admin | Manager | Sales | Order desk | Quoting | Production | Shop floor | Purchasing | Warehouse | Accounts | Read-only | Driver | Outside designer |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Selling prices | ✓ | ✓ | ✓ | ✓ | ✓ | | | | | ✓ | | | |
| Margins on quotes and items | ✓ | ✓ | ✓ | ✓ | ✓ | | | | | ✓ | | | |
| Costs, supplier prices | ✓ | ✓ | | ✓ | ✓ | | | ✓ | | ✓ | | | |
| Customer contact details | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | | ✓ | ✓ | ✓ | ✓ | own trips | |

## Selling prices

Quote prices, order line prices, customer price lists, invoices and sales figures on the
dashboard. Without it, the **Customer prices** and **Price increases** screens aren't in your
sidebar and money on the dashboard is left out.

## Margins

The profit margin on each price of a quote, the minimum margin flags on the quotes list, and the
markup on an item's price breaks. Sales / CSR see these without the costs behind them. Purchasing
sees an item's markup, with its costs. Margins on a customer's deliver-to prices show the cost
beside them, so those need costs.

## Costs

Board and material costs, supplier prices, job costing, stock values. Without it,
screens such as **Recost items**, **Board to order**, **Supplier invoices**, **Board prices**
and the valuation reports aren't in your sidebar.

## Customer contact details

A customer's street addresses, phone numbers, emails, contact people, payment terms, credit
standing and sales history. The rule from the plant: machine operators never see money or a
customer's contacts. They do see the customer's **name and code**, because they label skids.

Without it:

- BOLs, acknowledgements and job sheets show addresses by name only; delivery instructions show
  "[contact hidden]" in place of phone numbers and emails.
- You can't open a proof of delivery (the signed scan shows the address).
- Files on customers, quotes, orders and BOLs are hidden ([Files](files-on-records.md)).
- The contact exports aren't offered ([Exports](exports.md)).
- Customers and CRM aren't in the sidebar (they need **View customers and CRM**, which Shop
  floor and Warehouse / Shipping don't hold).
- Quotes aren't in the sidebar either (**View quotes**, which the same two don't hold).

An **Outside designer** sees no customers at all, only the company's name on a
[design request](../sales/design-requests.md) sent to them. Whatever you type or attach there, they
read: leave out prices and costs.

## Need to see them?

Ask an admin. A shop floor user who loads trucks and needs addresses can be given a second role
such as Warehouse / Shipping ([Getting more access](getting-access.md)).

## Related

- [Roles and permissions](roles-and-permissions.md)
