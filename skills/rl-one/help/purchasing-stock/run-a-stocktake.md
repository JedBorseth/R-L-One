---
title: Run a stocktake
summary: Freeze a count list, have people count on phones and tablets, watch the variances, and post the adjustments in one step.
screens: ["/stock/stocktakes", "/stock/stocktakes/$stocktakeId"]
roles: [purchasing, production, manager, admin]
---

# Run a stocktake

Freeze a count list, count on phones and tablets, then post the differences in one step.
Nothing changes stock until you post.

## Where

Inventory → **Stocktakes**. Needs `stock.view`. Starting one, counting, importing and cancelling
need `stock.edit` (Production / Planning, Purchasing, Warehouse / Shipping, Manager, Admin). **Post
adjustments** needs `stock.adjust` (Production / Planning, Purchasing, Warehouse / Shipping,
Manager, Admin).

## 1. Freeze the count list

1. Click **New stocktake**.
2. **Count**: **Everything**, **Finished parts** or **Material**. Optionally one location and
   one **Customer** (blank = all customers).
3. **Lines per count sheet**: blank for one sheet per location, or a number (1–500) to split
   long locations. Each location starts a new sheet.
4. A **Description** (defaults to "… stocktake").
5. Click **Freeze count list**. It shows how many lines on how many count sheets.

Avoid moving that stock until the count is posted. A part and location can be on only one open
stocktake at a time. If another open count has some of the lines, nothing is frozen: it names that
stocktake with a link to it, and how many lines it has. Post or cancel it to count everything on
the new one, or click **Freeze the other N lines** to leave those to it.

## 2. Count

- Click **Count** to open the [counting screen](count-a-stocktake.md) on a phone or tablet.
  Several people can count at once; each count adds to its line.
- **Print** the count sheets to hand out (pick a sheet, or **Every sheet**): a landscape PDF, each
  count sheet starting a new page.
- **Import counts**: paste rows from a scanner file or spreadsheet, part or pallet number,
  quantity, and optionally location (`ZZ-PART-1,120`), or load the file. A file with a headings
  row is read by its headings. It says how many of the file's rows it read and lists every row it
  leaves out with its row number and why ("433 sheets" isn't a plain number, no count, no such
  part), before you import and again after. The rows left out stay in the box to correct and import
  again.
- A big file shows how many rows are in so far. Keep the window open until it is done. If the
  connection drops part way, the rows still to go stay in the box: press **Import** to carry on.
- Board shows its sheet size in inches first, on the list, the printed sheets, the CSV (**Size**)
  and the counting screen. A line not counted yet prints a blank to write the count on.
- To count in a spreadsheet, **Export CSV**, fill in the **Counted** column, and import that file.
  Lines with nothing in Counted are left as not counted, and lines already counted are left out, so
  importing it twice doesn't count anything twice.

## 3. Watch the progress

**Progress** shows **Lines counted**, **Lines with a variance**, **Counters**, and with costs
**Variance value**, **Book value** and **Counted value**. The **Count list** shows each line's
**Location**, **Part**, **Description**, **Unit**, **Book**, **Now**, **Counted**, **Variance**,
**Counts**, **Last counted**, **Counted by** (and with costs **Unit cost**, **Counted value**,
**Variance value**). When finished stock is on the list it also shows **Customer ref**, the
customer's own reference for the item; the printed sheets and the CSV export carry it too. Filter:
**All**, **Not counted**, **Variances**, **Moved**. Stock found off the list shows under "Found
during the count" with a book of 0. A count entered by mistake can be deleted from the counts
list.

## What the stocktake is worth

Values need `costs.view` (Order desk, Quoting, Purchasing, Accounts, Manager, Admin); without it
they are left out of the screen, the print and the CSV.

- **Counted value** is the stock counted, at each line's unit cost: the count times **Unit
  cost**. Unit cost is the average cost of the line's pallets when the list was frozen, the
  same cost **Book value** uses. For stock found during the count it is
  the average cost of the part's pallets anywhere, or the part's own cost when it has none.
- A line nobody has counted shows a dash, not $0.00, and adds nothing to the totals. A line
  counted as 0 is worth $0.00.
- **Variance value** is what posting moves the stock value by: each pallet it changes, at that
  pallet's own cost. It can be more or less than the variance times **Unit cost**, and isn't zero
  when two pallets of one part are out by the same amount either way.
- Under each count sheet, **Sheet value** gives that sheet's book, counted and variance
  values. It covers every line on the sheet, even when a filter hides some. Stock found during
  the count has its own **Found stock value**.
- **Counted value** under **Progress** is the whole stocktake.
- The printed sheets carry the same figures, and the CSV has a **Counted value** column beside
  **Sheet**, so a spreadsheet can total it by sheet.

## 4. Post

1. Click **Post adjustments**.
2. Choose whether to **Count the N uncounted lines as zero** (otherwise their stock is left as
   it is).
3. If stock moved on some lines since the list was frozen ("Now" differs from "Book"), confirm
   they were counted after the stock moved (recounted). Otherwise recount them first.
4. Read the warnings, if any. **Pallets missed**: a line counted pallet by pallet with some of its
   pallets not counted; posting empties those. **No cost**: counted stock that adds $0.00 to the
   value until a cost is set on the part.
5. Click **Post N adjustments**. Each line's stock is set to its count, from the stock there now,
   as **Stocktake** movements in the stock audit. A pallet counted by its number is set to that
   count; a shortage counted by part number comes off the part's other pallets, smallest first. This can't be undone; a later stocktake or
   adjustment corrects it.

**Cancel stocktake** instead keeps the counts for reference, posts nothing, and frees its parts
for a new stocktake. **Export CSV** downloads the count list.

A line counted the same as its stock posts no movement. Each part's page lists the stocktakes
it was on under **Stocktakes**, with its book, count and variance on each, so a count that found
the stock right still shows there ([Inventory](stock.md#a-parts-page)).

## Coming from the old system

Replaces stocktake sheets (`PCKp020`, `PCKp021`), Enter Stock Take (`PCKs007`), Import Stock
Take (`PCKs028`) and the stocktake valuations (`PCKp029` finished parts, `PCKp030` material):
the stocktake page values the stock counted by line, by count sheet and in total. Counts come
in by scan or import, not sheet by sheet; posting needs no approval.

## Related

- [Count stock on a phone or tablet](count-a-stocktake.md)
- [Adjust stock](adjust-stock.md)
- [Inventory audit](stock-audit.md)
