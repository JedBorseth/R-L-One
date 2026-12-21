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
need `stock.edit` (Purchasing / Stores, Production / Planning, Manager, Admin). **Post
adjustments** needs `stock.adjust` (Purchasing / Stores, Manager, Admin).

## 1. Freeze the count list

1. Click **New stocktake**.
2. **Count**: **Everything**, **Finished parts** or **Material**. Optionally one location and
   one **Customer** (blank = all customers).
3. **Lines per count sheet**: blank for one sheet per location, or a number (1–500) to split
   long locations. Each location starts a new sheet.
4. A **Description** (defaults to "… stocktake").
5. Click **Freeze count list**. It shows how many lines on how many count sheets.

Avoid moving that stock until the count is posted. A part and location can be on only one open
stocktake at a time.

## 2. Count

- Click **Count** to open the [counting screen](count-a-stocktake.md) on a phone or tablet.
  Several people can count at once; each count adds to its line.
- **Print** the count sheets to hand out (pick a sheet, or **Every sheet**).
- **Import counts**: paste rows from a scanner file or spreadsheet, part or pallet number,
  quantity, and optionally location (`ZZ-PART-1,120`). Rejected rows are listed with why.

## 3. Watch the progress

**Progress** shows **Lines counted**, **Lines with a variance**, **Counters**, and with costs
**Variance value** and **Book value**. The **Count list** shows each line's **Location**,
**Part**, **Unit**, **Book**, **Now**, **Counted**, **Variance**, **Counts**, **Last counted**
(and with costs **Unit cost**, **Variance value**). Filter: **All**, **Not counted**,
**Variances**, **Moved**. Stock found off the list shows under "Found during the count" with a
book of 0. A count entered by mistake can be deleted from the counts list.

## 4. Post

1. Click **Post adjustments**.
2. Choose whether to **Count the N uncounted lines as zero** (otherwise their stock is left as
   it is).
3. If stock moved on some lines since the list was frozen ("Now" differs from "Book"), confirm
   they were counted after the stock moved (recounted). Otherwise recount them first.
4. Click **Post N adjustments**. Each line's stock is set to its count, from the stock there now, as **Stocktake**
   movements in the stock audit. This can't be undone; a later stocktake or adjustment corrects it.

**Cancel stocktake** instead keeps the counts for reference, posts nothing, and frees its parts
for a new stocktake. **Export CSV** downloads the count list.

## Coming from the old system

Replaces stocktake sheets (`PCKp020`, `PCKp021`), Enter Stock Take (`PCKs007`), Import Stock
Take (`PCKs028`) and the sheet valuations. Counts come in by scan or import, not sheet by sheet;
posting needs no approval.

## Related

- [Count stock on a phone or tablet](count-a-stocktake.md)
- [Adjust stock](adjust-stock.md)
- [Inventory audit](stock-audit.md)
