---
title: Request a sample and record the reply
summary: Log a sample request against an item, change it while it is pending, and record whether the customer approved or rejected it.
screens: ["/samples", "/specs/$specNo"]
roles: [sales, estimating, manager, admin]
---

# Request a sample and record the reply

Keep track of samples sent to customers and what they said, against the item and version the
sample was made to.

## Where

Sales → Samples → **New sample request**, or the item page's **Samples** panel → **New
sample**. Needs `estimating.edit`.

## Request a sample

1. Click **New sample request** (or **New sample** on the item, which fills in the item).
2. Pick the **Item** (search by item number, customer, customer ref or description). Each one
   shows its status. The list leaves out approved and live items: for a sample of a product you
   already make, tick **Include approved items** first.
3. If the item has more than one version, pick the **Version** (it starts on the latest).
4. Fill in **Quantity**, **Requested by** (who asked for it), **Requested on**, **Due** and
   **Notes** ("Two plain, one printed, for a trial pack").
5. Click **Request sample**. It is numbered on the item and shows as pending.

To correct a pending request, click **Change** on its row, edit and **Save changes**.

## Record the customer's reply

1. On the pending sample's row, click **Record reply**.
2. Pick the **Customer's answer**: **Approved** or **Rejected**.
3. Fill in **Approved or rejected by**, **Replied on** and notes ("Flaps too short, needs 0.25 in.
   more").
4. Click **Save reply**.

## Good to know

- An item of any status can have a sample. Can't find the one you want? It is probably approved
  or live: tick **Include approved items**. Unticking it clears an approved or live item you had
  picked.
- **New sample** on an item's page works whatever the item's status, with nothing to tick.
- A rejected sample usually means a change to the item: if it is approved already, raise a
  [new version](change-an-approved-item.md).
- A sample request is a record of what was asked and answered; it raises no job or order.

## Related

- [Samples](samples.md)
- [Item page](item-page.md)
