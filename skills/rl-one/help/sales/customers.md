---
title: Customers
summary: The list of trading accounts and prospects, with credit standing, rep and headline numbers.
screens: ["/customers"]
roles: [sales, estimating, production, purchasing, accounts, manager, admin, readonly]
---

# Customers

Every trading account and prospect, who looks after it and how its credit stands. Open an account
from here to see its record.

## Where

Sales → **Customers**. Needs `sales.view` (every role but Shop floor and Driver).

## What it shows

Four figures across the top:

- **Active accounts**, with how many are inactive.
- **Prospects**: accounts not trading yet.
- **Credit attention**: accounts on stop, over their limit or marked Refer.
- **New this month**, against last month, with a small chart of the last 12 months.

[Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds them
away.

Then the list. It loads a page at a time: scroll down, or press **Load more** at the bottom,
for the rest ("First 100 accounts" means there are more).

| Column | What it is |
| --- | --- |
| Code | The account code. |
| Name | Greyed, with an **Inactive** tag, when the account is inactive. |
| Type | Customer or Prospect. |
| Rep | The salesperson on the account. |
| Credit | Clear, Refer, Over limit, Pro forma, New / closed or On stop. |
| Phone, Postcode | From the account's details. |
| Added | When the account was created. |

## Finding an account

- Type in **Search code, name, postcode…**.
- Filter by **Type**, **Rep** (including "No rep"), **Credit** or **Status** (Active / Inactive)
  with the filter buttons in the toolbar. **Status** is a hidden column: show it from the column
  menu to see it.
- Click a column heading to sort.
- Click a row to open the account ([A customer's record](customer-record.md)).
- The search and filters are kept in the page address, so a filtered list can be bookmarked or
  shared.

## Actions

- **New customer** (top right): opens a new account or prospect. Needs `sales.edit` (Sales / CSR,
  Manager, Admin). See [Add a customer or prospect](add-a-customer.md).
- **Export CSV**: the list as filtered, every page of it, as a spreadsheet.

## Good to know

- Prospects live in the same list as customers. Filter **Type** to Prospect to see only them.
- The **Credit attention** figure is the quickest way to find accounts on stop: filter **Credit**
  to On stop. See [Put an account on stop, or lift it](put-an-account-on-stop.md).
- Accounts are never deleted. One you no longer trade with is set inactive on its record.

## Coming from OrderlineBOX

Replaces Customer Details (`SLPm010`) and Prospect Details (`PCKm006`): customers and prospects
are one list here, told apart by Type.

## Related

- [A customer's record](customer-record.md)
- [Add a customer or prospect](add-a-customer.md)
- [Edit a customer's details](edit-a-customer.md)
