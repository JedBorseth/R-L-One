---
title: Customers
summary: The list of trading accounts and prospects, with address, rep, last contact, next follow-up and headline numbers, and which are on stop.
screens: ["/customers"]
roles: [sales, estimating, production, purchasing, accounts, manager, admin, readonly]
---

# Customers

Every trading account and prospect, where it is and who looks after it. Open an account from here
to see its record.

## Where

Sales → **Customers**. Needs `sales.view` (the office roles: not Shop floor, Warehouse /
Shipping, Driver or Outside designer).

## What it shows

Four figures across the top:

- **Active accounts**, with how many are inactive.
- **Prospects**: accounts not trading yet.
- **Credit attention**: accounts on stop, over their limit or marked Refer.
- **New this month**, against the same days of last month, with a small chart of the last 12 months.

[Hide figures](../general/lists-and-tables.md#hide-the-figures-above-a-list) folds them
away.

Then the list. It loads a page at a time: scroll down, or press **Load more** at the bottom,
for the rest ("First 100 accounts" means there are more).

| Column | What it is |
| --- | --- |
| Code | The account code. |
| Name | Greyed, with an **Inactive** tag, when the account is inactive. An account on stop has an **On stop** tag. |
| Type | Customer or Prospect. |
| Stage | Where a prospect stands in the sales pipeline: Lead, Qualified, Quoted, Follow up, Not a fit or Lost. A dash when it has none (customers usually have none). Sorts in that order. |
| Rep | The salesperson on the account. |
| Last contact | The latest entry in the account's contact log. Quotes sent from RL One count. Sort by it to put accounts nobody has been in touch with first. |
| Next follow-up | When the account's earliest open CRM task is due. |
| Phone | From the account's details. |
| Address | The billing address on one line: street, city, province and postcode. A long street is cut short; hold the pointer over it to read it all. Sorts by city. |

On a narrow screen the list leaves out **Type** first, then **Phone**, **Last contact** and
**Next follow-up**. **View** says how many are hidden; tick one there to bring it back.

**Tax code**, **Currency**, **Terms** and **Credit limit** are hidden columns: tick them under **View**.
**Export CSV** has them all, with **Tax to check** and the tax number.

Customers come before prospects, and the newest of each first, until you sort.

## Finding an account

- Press **Customers** or **Prospects** above the list for one or the other, or **Everyone** for both.
- Type in **Search code, name, street, city…**. It finds a code, a name, or any part of the address
  (street, city, province or postcode).
- Filter by **Type**, **Stage** (including "No stage"), **Rep** (including "No rep"), **Credit**,
  **Area**, **Classification**, **Market**, **Sector** (each including "None") or **Status**
  (Active / Inactive) with the filter buttons in the toolbar. **Status** is a hidden column: show it from the column
  menu to see it. **Credit** and
  the four analysis codes are filters only; to read an account's, open it.
- Filter by **Tax to check** for the customers whose tax code accounting should look at: **Not its
  province's**, **Has no rate**, **No tax code**, **Province not in Setup** (no code there to check
  against) and **PST left off** (right only for a PST-exempt customer). It goes by the billing address.
- Click a column heading to sort. **Address** puts the customers of one city together.
- Click a row to open the account ([A customer's record](customer-record.md)).
- The search and filters are kept in the page address, so a filtered list can be bookmarked or
  shared.

## Actions

- **New customer** (top right): opens a new account or prospect. Needs `sales.edit` (Sales / CSR,
  Order desk, Quoting, Accounts, Manager, Admin). See [Add a customer or
  prospect](add-a-customer.md).
- **Export CSV**: the list as filtered, every row of it, as a spreadsheet. It also has the credit
  status, the date added, and the street, city, province, postcode and country in columns of their
  own.

## Good to know

- Prospects live in the same list as customers. Filter **Type** to Prospect to see only them.
- Work the pipeline from here: filter **Stage** to Follow up, add your name under **Rep**, and
  sort by **Stage**. An account's stage is set on [Edit](edit-a-customer.md).
- The prospects that came from the Notion CRM have their Notion history in their **Contact log**
  (logged by "Notion import") and what Notion knew beyond that in their account notes.
- The **Credit attention** figure is the quickest way to find accounts on stop: filter **Credit**
  to On stop. See [Put an account on stop, or lift it](put-an-account-on-stop.md).
- Accounts are never deleted. One you no longer trade with is set inactive on its record, and
  one keyed under the wrong code has its
  [code changed](edit-a-customer.md#change-the-account-code). A customer entered twice is
  [merged into the other](edit-a-customer.md#merge-a-duplicate-customer): the duplicate leaves this
  list, and its record still opens by its code.

## Coming from the old system

Replaces Customer Details (`SLPm010`) and Prospect Details (`PCKm006`): customers and prospects
are one list here, told apart by Type.

## Related

- [A customer's record](customer-record.md)
- [Add a customer or prospect](add-a-customer.md)
- [Edit a customer's details](edit-a-customer.md)
