---
title: Income accounts and charge items
summary: Set up the accounts invoice lines are charged to, which account each style goes to, and the charge items (admin fee, tariff charge) a manual invoice line can bill.
screens: ["/setup/codes"]
roles: [accounts, manager, admin]
---

# Income accounts and charge items

Every invoice line is charged to an **income account**: the account you key it to in
QuickBooks. **Charge items** are the things you bill that are not boxes (an admin fee, a tariff
charge, freight), each with its own account, so a manual invoice line can be picked instead of
typed.

## Where

Setup → Company and access → **Code tables** → **Code table**: **Income accounts** or **Charge items**. Accounts
(`invoicing.edit`), Manager and Admin can add, change and retire these two tables; the other
code tables stay with Manager and Admin.

## Add an income account

1. Pick **Income accounts** in **Code table**.
2. **Code**: the account's number or short name as QuickBooks has it (1–20 letters, digits,
   spaces and `_ . / -`). **Description**: what it is ("Product sales").
3. Tick **Default income account** for the one lines go to when nothing below says otherwise. The first account you add
   becomes the default; ticking another moves it there.
4. **Save**.

## Say what goes to each account

Below the accounts, **What goes to each account** lists every live style, then **Items with no style
(bought-in goods)**, **Pallets charged**, **Charges on an order** and **Freight**. Pick an account
beside each one that shouldn't go to the default; it saves as you pick. New invoice lines get it by
themselves. Lines already on invoices keep the account they have.

- A style is one row whatever its flute.
- Pick **The default (…)** to take a style's account off again.
- An account you retire stays shown, with a note: its lines go to the default until you pick another.

## Add a charge item

1. Pick **Charge items** in **Code table**.
2. **Code** (`ZZADMIN`) and **Description**: what prints on the invoice line ("Admin fee").
3. **Income account**: the account it is charged to, or "The default account".
4. **Usual price** and **Per** (blank: you type the price on each invoice), and **Tax code**
   ("The customer's" unless it is always taxed one way).
5. **Save**. The list shows each item's price, tax and account.

## Good to know

- On a [manual invoice](raise-a-manual-invoice.md), the line's **Part or charge** picker lists
  the charge items first, then the customer's parts, then the stock items. Picking a charge item
  fills the description, price, per, tax and **Account**; you can still change any of them.
- Which account a line gets: the one picked on a manual invoice's line; on a credit note, the account
  of the line it credits; otherwise the one set under **What goes to each account**, else the
  default. A manual invoice line for a part or an order says **As set for this item** until you pick
  another. Invoices raised before you set up accounts have none.
- The account shows on the [invoice page](invoice-page.md), the invoice sheet and in the
  [invoice export](invoice-export.md) file (**Income Account**, **Income Account Name**). It is
  never printed on the customer's invoice.
- Change a line's account with **Edit** while the invoice is to issue
  ([correct a pending invoice](correct-a-pending-invoice.md)), or **Amend** once issued and not
  yet posted ([amend an issued invoice](amend-an-issued-invoice.md)).
- Retire an account or charge item rather than delete it: invoices keep it, new lines can't
  pick it. Retiring the default account makes the next account (by sort order) the default.
- RL One doesn't post to QuickBooks yet: the account is for you to read when keying invoices in.
- Charges typed on a sales order (plates, dies) are not charge items, so they all go to the
  account set for **Charges on an order**.

## Coming from the old system

The old system had no account on an invoice line, and its charge types were only a list
([docs/departures.md](../../../../docs/departures.md)).

## Related

- [Code tables](../general/code-tables.md)
- [Raise a manual invoice](raise-a-manual-invoice.md)
- [Invoice export](invoice-export.md)
