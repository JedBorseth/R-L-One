---
title: Operator accounts
summary: Link each machine operator code to the operator's own Microsoft 365 account, so the shop floor tablet books their timers to them.
screens: ["/setup/codes"]
roles: [admin, manager, production, shopfloor]
---

# Operator accounts

Operators sign in to a machine's tablet with their own Microsoft 365 account. Linking that account
to their operator code means every timer they start is booked to them without asking.

## Where

Setup → Company and access → **Code tables** → pick **Operators** in Code table. **Operator accounts** is below the
list: "An operator signed in with a linked account is put on every timer they start. An account
with no link picks an operator on the tablet."

## Steps

1. Find the operator in the list.
2. In **Microsoft 365 account**, type their @rlpackaging.ca email (it suggests staff who have
   signed in) where it says "Not linked", and click **Save**.
3. To remove a link, click **Unlink**.

## Good to know

- One account links to one operator, and one operator to one account.
- An operator can link their own account once, on the tablet. Changing or removing a link is
  done here, with `machines.edit` (Production / Planning, Manager, Admin).
- The operator also needs a role to sign in at all (usually Shop floor).
- Add new operators as codes in the same table first.

## Related

- [Code tables](code-tables.md)
- [Shop floor tablet](../production/floor-tablet.md)
