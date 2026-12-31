---
title: Roles and permissions
summary: The thirteen roles in RL One, what each can see and do, and how roles add up when you hold more than one.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly, driver]
---

# Roles and permissions

What you can do in RL One depends on your **roles**. Each role is a fixed bundle of
**permissions**, single things like "Edit sales orders" or "See selling prices". Admins give
roles; nobody can make up new ones.

## The roles

| Role | Can | Sees money? |
| --- | --- | --- |
| **Admin** | Everything, including users and roles, the company details, and [opening a closed accounting period again](../despatch-finance/accounting-periods.md#open-a-closed-period-again) | Prices and costs |
| **Manager** | Everything except managing users and opening a closed accounting period again | Prices and costs |
| **Sales / CSR** | Edit customers, CRM, items (their potential value too), quotes and sales orders; view every other area | Selling prices and margins, no costs |
| **Order desk** | Everything an order passes through: customers, quotes, items, customer prices, sales orders, purchase orders, jobs and job sheets, dies and plates, shipping, and creating and issuing invoices; view every other area | Prices and costs |
| **Quoting** | Edit items, quotes and samples, customers and CRM, customer prices and price increases; keep the quoting rates, board prices, grades and supplier prices; approve quotes and item prices; view every other area | Prices and costs |
| **Production / Planning** | Edit jobs and planning, book production, keep machines and dies and plates, edit and adjust stock, plan deliveries and ship; view every other area | No |
| **Shop floor** | View jobs, items, sales orders, dies and plates, stock and shipping; book production | No; no quotes or customer contact details either |
| **Purchasing** | Edit suppliers and purchase orders, receive goods, edit and adjust stock, decide where a job's board comes from; view every other area | Costs, no selling prices |
| **Warehouse / Shipping** | Receive goods and return them to the supplier, issue board to jobs, edit and adjust stock, ship (BOLs, trips, returns); view jobs, items, sales orders, dies and plates, suppliers and purchase orders | No; sees customer addresses and phone numbers, but no customers list, quotes or invoices |
| **Accounts** | Match supplier invoices, with their tax and credit notes; invoices, credit notes and voids, issue and post, amend issued invoices, accounting calendar and period end, credit overrides for accounts on stop; edit customers, and set their credit status, credit limit and payment terms; view every other area | Prices and costs |
| **Read-only** | Look at every area, change nothing | No |
| **Driver** | Driver mode on a phone only: their own trips, with addresses and phone numbers, and recording deliveries | No |
| **Outside designer** | For someone outside the company who draws for us: the [design requests](../sales/design-requests.md) sent to them, with their files and comments. Nothing else: no dashboard, items, dies, quotes, customers, orders, jobs or stock | No; no customer contact details either |

Sales / CSR, Order desk, Quoting, Production / Planning, Purchasing, Accounts and Read-only can
view every area (customers, items and quotes, orders, production, purchasing, stock, shipping,
invoices, setup tables). Shop floor, Warehouse / Shipping, Driver and Outside designer see only
what their work needs.

Setup tables are Admin's and Manager's to edit, with three exceptions: Quoting keeps what quotes
are priced from (the quoting rate tables, board prices, board and roll grades, supplier prices),
Production / Planning keeps the machines, and Accounts and Order desk keep the income accounts
and charge items.

Some things belong to one job on purpose:

- A customer's **credit status, credit limit and payment terms**: Accounts, Manager, Admin.
  Everyone else who edits customers sees them greyed out.
- **Deleting items for good** and **archiving old items in bulk**: Manager, Admin.
- **Receiving goods** is separate from buying: Warehouse / Shipping books goods in without
  being able to raise or change a purchase order.

## Several roles add up

You can hold more than one role; you get everything each of them allows. A shop floor lead who
also loads trucks might hold **Shop floor** and **Warehouse / Shipping**, which adds shipping and
customer addresses. Someone who plans the plant and runs the warehouse might hold **Production /
Planning** and **Warehouse / Shipping**. Your [dashboard](dashboard.md) gets a tab for each role.

## How it shows on screen

- The sidebar and the command menu list only the screens you can open.
- Buttons you can't use aren't shown (no **New order** for Read-only). Where the next step is
  somebody else's, the page names the roles that can do it, often with a button to
  [ask them](ask-a-colleague.md).
- A link to a screen you can't open shows "You don't have access to this screen", and whose it is.
- Acknowledgements, invoices and quotes print only for roles that see selling prices.
- Prices, costs and contact details are blank where you can't see them
  ([details](prices-costs-and-contact-details.md)).
- Changes to your roles apply on your next click.

## The permissions

Admins see the full list, in plain words, on **Setup → Users and roles → Roles**: one card per
role with every permission it grants. Some you'll hear about:

- **See selling prices**, **See the profit margins on quotes and items** and **See costs and
  supplier prices** are separate. Sales / CSR have the first two.
- **See customer addresses, phone numbers, emails, contacts, terms and credit**: every role but
  Shop floor and Outside designer.
- **View quotes** is separate from **View items and samples**: Shop floor and Warehouse / Shipping
  see items but no quotes.
- **Send and change design requests, and accept the drawings**: Sales / CSR, Order desk, Quoting,
  Production / Planning, Manager, Admin.
- **Approve or reject quotes, and approve items**: Quoting, Manager, Admin.
- **Decide board sourcing**: Purchasing, Manager, Admin.
- **Receive goods, and return them to the supplier**: Purchasing, Warehouse / Shipping, Manager,
  Admin.
- **Keep dies and printing plates, and add drawings to items**: Order desk, Production /
  Planning, Manager, Admin.
- **Set a customer's credit status, credit limit and payment terms**: Accounts, Manager, Admin.
- **Let one order or shipment through for an account on stop**: Accounts, Manager, Admin.
- **Manage users and roles**: Admin only.

## Coming from the old system

The old system ticked 12 security groups (IT, Director, Sales, Accounts, Stores, Shopfloor…) on
each user and each program, with a separate Spec Pricing Access setting and some screens behind
passwords. RL One has thirteen fixed roles instead, sized to the jobs people do, and prices,
costs and contact details are permissions of their own.

## Someone outside the company

The **Outside designer** role is for a person who is not staff and has no @rlpackaging.ca
address. They sign in with their own address, as a guest of the company's Microsoft 365, once
an admin has added them, and they can hold no other role. They get one page, with no sidebar and
no search: the [design requests](../sales/design-requests.md) sent to them
([Give someone a role](give-someone-a-role.md#someone-outside-the-company)).

## Related

- [Who sees prices, costs and contact details](prices-costs-and-contact-details.md)
- [Ask a colleague for a step your role can't do](ask-a-colleague.md)
- [Getting more access](getting-access.md)
- [Users and roles](users-and-roles.md)
