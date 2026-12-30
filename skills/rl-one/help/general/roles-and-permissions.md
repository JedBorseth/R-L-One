---
title: Roles and permissions
summary: The ten roles in RL One, what each can see and do, and how roles add up when you hold more than one.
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
| **Admin** | Everything, including users and roles, and the company details | Prices and costs |
| **Manager** | Everything except managing users | Prices and costs |
| **Sales / CSR** | Edit customers, CRM, items (their potential value too), quotes and sales orders; view every other area | Selling prices and margins, no costs |
| **Quoting** | Edit items, quotes and samples, customer prices and price increases; approve quotes and item prices | Prices and costs |
| **Production / Planning** | Edit jobs and planning, book production, edit stock parts, transfers and allocations | No |
| **Shop floor** | View jobs, items, sales orders, stock and shipping; book production | No; no customer contact details either |
| **Purchasing / Stores** | Edit suppliers, purchase orders and goods in; edit and adjust stock; decide where a job's board comes from; ship | Costs, no selling prices |
| **Accounts** | Match supplier invoices, with their tax and credit notes; invoices, credit notes and voids, issue and post, amend issued invoices, accounting calendar and period end, credit overrides for accounts on stop | Prices and costs |
| **Read-only** | Look at every area, change nothing | No |
| **Driver** | Driver mode on a phone only: their own trips, with addresses and phone numbers, and recording deliveries | No |

Every role except Shop floor and Driver can view every area (customers, items and quotes, orders,
production, purchasing, stock, shipping, invoices, setup tables). Only Admin and Manager can edit
setup tables.

## Several roles add up

You can hold more than one role; you get everything each of them allows. A shop floor lead who
also loads trucks might hold **Shop floor** and **Purchasing / Stores**, which adds shipping and
customer addresses. Your [dashboard](dashboard.md) gets a tab for each role.

## How it shows on screen

- The sidebar and the command menu list only the screens you can open.
- Buttons you can't use aren't shown (no **New order** for Read-only).
- A link to a screen you can't open shows "You don't have access to this screen".
- Prices, costs and contact details are blank where you can't see them
  ([details](prices-costs-and-contact-details.md)).
- Changes to your roles apply on your next click.

## The permissions

Admins see the full list, in plain words, on **Setup → Users and roles → Roles**: one card per
role with every permission it grants. Some you'll hear about:

- **See selling prices**, **See the profit margins on quotes and items** and **See costs and
  supplier prices** are separate. Sales / CSR have the first two.
- **See customer addresses, phone numbers, emails, contacts, terms and credit**: every role but
  Shop floor.
- **Approve or reject quotes**: Quoting, Manager, Admin.
- **Decide board sourcing**: Purchasing / Stores, Manager, Admin.
- **Let one order or shipment through for an account on stop**: Accounts, Manager, Admin.
- **Manage users and roles**: Admin only.

## Coming from the old system

The old system ticked 12 security groups (IT, Director, Sales, Accounts, Stores, Shopfloor…) on
each user and each program, with a separate Spec Pricing Access setting and some screens behind
passwords. RL One has ten fixed roles instead, and prices, costs and contact details are
permissions of their own.

## Related

- [Who sees prices, costs and contact details](prices-costs-and-contact-details.md)
- [Getting more access](getting-access.md)
- [Users and roles](users-and-roles.md)
