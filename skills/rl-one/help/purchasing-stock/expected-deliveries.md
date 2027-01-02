---
title: Expected deliveries
summary: What is still to arrive on POs, by day, with an ETA (and AM/PM) kept apart from the due date; change ETAs one line or many at once, see the calendar, and the forklift tablet view.
screens: ["/expected-deliveries", "/expected-deliveries/forklift"]
roles: [purchasing, manager, admin, shopfloor, production, accounts, estimating, sales, readonly]
---

# Expected deliveries

Every purchase order line still to come in, by the day it is expected, so the office can plan
and the forklift drivers know roughly when sheets are coming, what size and how many.

## Where

Purchasing → **Expected deliveries**. Needs `stock.view`, so the forklift drivers (Shop floor)
see it as well as the office. Changing an ETA, the unload spot or the pallets needs
`purchasing.edit` (Order desk, Purchasing, Manager, Admin).

## The ETA and the due date

Each line has two dates:

- **Due**: the date on the PO line. It is locked once the PO is printed or sent.
- **ETA**: when the office now expects it, with **AM**, **PM** or any time that day. Until
  someone sets one, the ETA is the day of the collection trip that fetches it (our pickups),
  else the due date.

The PO's own page shows the ETA as **Expected**. When a job's board is expected after its order line
is due, the order says so at the top, and changing the ETA tells whoever follows the order.

Keeping them apart shows how late suppliers run: the **Due** column says how many days late (or
early) the ETA is against the due date.

## The list

**List** (the default) shows one row per PO line, under a heading for each day, with **Late** at
the top (expected before today, still to come) and **No date** at the bottom. Each heading
totals the lines, sheets and pallets.

Columns: **ETA**, **Status**, **Supplier**, **Pickup** (**Our pickup** when one of our trucks
collects it), **PO** (number/line), **Supplier's PO** (the number on the load tag, when it has an
item code), **Size / grade or item** (a sheet's width × length in
inches and its board grade; the description for anything else), **To come**, **Pallets**,
**Customer**, **Job**, **Job runs** (the day it is planned to run), **Due**, **Unload**
and **Last change**. A column may be left out to fit the screen; the note under the table
shows it again.

- **Status**: Not confirmed, Confirmed (the supplier confirmed the ETA), Late (the ETA has
  passed) or Part received.
- A warning triangle next to the job means the ETA is **after the day the job is planned to
  run**: chase the supplier or move the job.
- **Pallets** starting `~` are estimated (the item's pallet quantity, or the flute's sheets
  per stack for board); a plain number was entered by the office or on the collection trip.
  A dash means neither is on file: fill in the item's pallet quantity, or the flute's sheets per
  stack.
- **Unload** is Staging or a machine. Before one is set it shows the job's next machine with a
  question mark, as a hint.

Filters: **Show** picks what kinds of goods to list: **Sheets** (the default), **Rolls**,
**Bought-in boxes**, **Dies and plates** and **Ink and other**; tick several to see them
together. **Supplier** shows one supplier. **Sort each day by** ETA (morning first),
Supplier, PO number or Job run date. Lines drop shipped straight to a customer are not listed.

**Export CSV** saves the list as shown, every column in its own, for Excel. **Print** opens it
as a landscape PDF, grouped by day as on screen, with the filters in words above it.

## Change an ETA

1. Click the line's ETA (or **⋯** → **Change ETA**).
2. Pick the day under **Expected on**, and **Any time**, **AM** or **PM**.
3. Tick **Supplier confirmed this ETA** if they have.
4. Add a short **Note** (up to 200 characters), such as "supplier called: truck Tuesday".
5. Click **Save ETA**.

A day after the job is planned to run says so under the date: "The job runs 12/23/26, before this."
Goods due on the day itself are in time. You can still save it. Moving several lines names the ones
that come too late.

The PO line's due date does not change. The [chase list](chase-late-purchase-orders.md), the
dashboard's overdue PO lines, the order the goods are for and the customer's status page all go by
the ETA.

## Move several lines together

Tick the lines (or **Select all**), click **Move selected**, then set the day and note as
above. Each line keeps its own due date. When their confirmations differ, leave the box mixed to
keep each line's.

## Who changed it

**⋯** → **ETA history** lists every change of the line's ETA, newest first: when, who, from what
to what, whether it was confirmed, and the note. **Last change** in the list shows the latest.

## Unload spot and pallets

**⋯** → **Unload and pallets** (office only): **Unload to** the staging area or straight to a
machine, and **Pallets coming** when the supplier says how many (leave blank for the estimate).

## The calendar

**Calendar** shows the same lines by **Week** or **Month**: each day lists each supplier's
delivery with its sheets and pallets (green when confirmed, orange for our pickups), and the
day's total at the top. Late deliveries and ones with no date wait above the calendar.

The office drags a delivery onto another day to change its ETA: the ETA dialog opens on that
day for a note, and **Save ETA** moves every line of it. Clicking a delivery opens the same
dialog without changing the day.

## The forklift view

**Forklift view** (top right) opens a full-screen page for a tablet: what is expected
**today** (with anything late) and **tomorrow**, in large text, with no prices: when (AM/PM),
the supplier and PO, size and grade, how many, pallets, where to unload and the job. The arrow at
the top left returns to the list. Nobody can change an ETA there.

Staff who can book goods in (`goods.receive`) get a **Receive** button on each line: it opens
[Receive goods](receive-goods.md) for that PO. Shop floor users see the list without it. Here the
window works as the Forklift screen's do:

- Tap a box with a number in it and type: the new number replaces the old one. Tap it again to put the
  cursor between the digits.
- A load tag or any other code scanned while the cursor is in a count changes nothing: **That was a
  scan, not a count**.
- The delivery note's number can be scanned into **Supplier advice note**.
- Nothing is booked until you tap **Book receipt**. A scan never books it.

## Good to know

- Lines leave the list as soon as they are received in full or closed; a part-received line
  stays with what is still to come.
- Nothing here changes the PO itself; it is the office's plan for when goods arrive.

## Coming from the old system

New in RL One: the old system had only the PO due date and the
[Collection schedule](collection-schedule.md) (`PCKe019`).

## Related

- [Collection schedule](collection-schedule.md)
- [PO chase list](chase-late-purchase-orders.md)
- [Receive goods](receive-goods.md)
- [Send a PO](send-a-purchase-order.md)
