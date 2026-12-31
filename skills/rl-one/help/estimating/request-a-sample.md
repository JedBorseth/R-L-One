---
title: Request a sample, make it, send it and record the reply
summary: Log a sample request against an item, raise the job that makes it, mark it as sent with a packing slip, and record whether the customer approved or rejected it.
screens: ["/samples", "/samples/$id/packing-slip", "/specs/$specNo"]
roles: [sales, estimating, manager, admin]
---

# Request a sample, make it, send it and record the reply

Keep track of samples for customers, against the item and version each is made to: what was asked
for, the job that makes it, when it was sent, and what the customer said.

## Where

Sales → Samples → **New sample request**, or **New sample** on the
**Samples** tab of the item's or the customer's page. Needs `estimating.edit`.

## Request a sample

1. Click **New sample request** (or **New sample** on the item, which fills in the item).
2. Pick the **Item** (search by item number, customer, customer ref or description). Each one
   shows its status. The list leaves out approved and live items: for a sample of a product you
   already make, tick **Include approved items** first.
3. If the item has more than one version, pick the **Version** (it starts on the latest).
4. Fill in **Quantity**, **Requested by** (it starts as you), **Requested on**, **Due** and
   **Notes** ("Two plain, one printed, for a trial pack"). If **Requested by** is one of us, they
   are told when the sample is made; if it is someone else, you are.
5. Click **Request sample**. It is numbered on the item and shows as pending.

To correct a pending request, click **Change** on its row, edit and **Save changes**.

## From a quote with no item yet

On the quote's **Samples** tab, click **Ask for a sample** and fill in the same form. The quote needs
a customer. It is on the Samples list with the quote's number in place of an item. It can be sent and
answered as any other, but a job can be raised for it only once the quote is
[converted](convert-a-quote.md), which puts it on the item.

## Make the sample

1. On the pending sample's row, click **Make sample**. RL One raises a job for the sample's
   quantity, due on its due date, on the item's route, and says its number.
2. The row now shows **Being made** with the job: press its number to open it. It says how many
   are made and which machine is next.
3. Production plans it, prints its job sheet, gets its board and books it like any job. Its
   board is usually a stock sheet already in the building: **Issue material** on the job shows
   the sheet the sample needs and the stock sheets that fit, as Board decisions does
   ([Issue board](../production/issue-board.md#a-samples-board)). It is
   marked **Sample 1** (its number on the item), with the request's notes, wherever they see it.
4. When the last step is booked complete, the row says **Made**, and whoever asked for it gets a
   notification: "Sample made on job 1001".

The item does not have to be approved. It does need a route, a board and a sheet size, and the
request needs a quantity and a due date. If anything is missing, RL One lists all of it: put it
right on the item or the request and click **Make sample** again.

## Send it to the customer

1. On the sample's row, click **Mark sent**.
2. Fill in **Sent on**, **Sent by** (the courier, our truck, the rep) and **Tracking no.**
3. Check **Ship to**. It starts as the customer's default delivery address, or the account's own
   address when none is the default: pick another under
   **Use an address on file**, or type over it.
4. Click **Mark as sent**. The row says **Sent**.
5. Click **Packing slip** on the row, then **Print**, and put it in the parcel.

To put a mistake right, pick **Correct sending** from the row's **⋯** menu; **Not sent after all**
there takes it back.

## Record the customer's reply

1. On the pending sample's row, click **Record reply**.
2. Pick the **Customer's answer**: **Approved** or **Rejected**.
3. Fill in **Approved or rejected by**, **Replied on** and notes ("Flaps too short, needs 0.25 in.
   more").
4. Click **Save reply**.

## Good to know

- An item of any status can have a sample, unless it is archived: restore it first. Can't find the one you want? It is probably approved
  or live: tick **Include approved items**. Unticking it clears an approved or live item you had
  picked.
- **New sample** on an item's page works whatever the item's status, with nothing to tick. An
  archived item has no such button.
- A rejected sample usually means a change to the item: change it, or raise a new version
  ([Change an approved item](change-an-approved-item.md)).
- Samples never go into stock: there is nothing to book to stock or write off, and they can't be
  sold or allocated to an order. The board and time used are the job's cost.
- One sample has one job. Clicking **Make sample** twice raises only one. If the job is
  cancelled, the sample goes back to **To make** and can be made again.
- **Changing a request that has a job**: the job takes the new quantity until work starts on it
  (board issued or anything booked), and the new due date until it is complete. After that the
  change is refused. To make more once it is complete, request another sample. New notes show on
  the job straight away.
- A change made on the job itself doesn't change the request.
- While a sample is being made, what is made (size, board, print, die…) can't be changed on that
  version. Finish or cancel the job first, or raise a new version. Packing and references can.
- Recording the reply doesn't stop the job. If it is still open, cancel or complete it.
- An order or a stock job still needs the item approved, sample or not.
- A bought-in item can't be made here. For a kit, request a sample of each component.
- A sample made somewhere else, such as a bought-in item's, can be marked as sent without a job.
  One its job is still making can't: complete the job first.
- A sample doesn't go on a BOL, and charging for one is not in RL One yet.

## Related

- [Samples](samples.md)
- [Item page](item-page.md)
