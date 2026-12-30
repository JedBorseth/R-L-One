---
title: Files on a record
summary: Upload, open, rename, note and delete files (artwork, dielines, customer POs, photos) on customers, quotes, items, orders, jobs, POs, suppliers, BOLs, goods receipts, supplier invoices, returns, trips, CRM tasks, dies and plates.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Files on a record

Keep the files that go with a record on the record itself: artwork, dielines and drawings,
customer POs, letters, photos and PDFs.

## Where

The **Documents** tab on a customer, item, quote, sales order, job, purchase order, supplier, BOL,
goods received note, supplier invoice, customer return, collection trip or complaint, under
the record's header (on a supplier quote request, **Files for the supplier** on its page). It is tinted and shows how many documents there are, so you know without
opening it ([A record's tabs](record-tabs.md)). A die or printing plate keeps its files behind
the paperclip in the **Files** column of the Dies or Printing plates list
([Dies and printing plates](../production/dies-and-plates.md)), and the items that use it show
them on their Documents tab.

Three records have no page of their own. The paperclip on a delivery trip's card, on a CRM task's
row or on a return to a supplier opens its files, with its history below them.

## Steps

1. **Upload**: click **Upload files** and pick one or more, or drag them onto the panel.
   On a phone or tablet, **Take photo** opens the camera and adds the picture, for example of
   [damaged goods](../purchasing-stock/receive-goods.md#damage).
2. **Open**: click the file's name. PDFs and pictures (JPG, PNG, GIF, WebP) open in place; other
   files download. The download button beside it saves any file.
3. **Rename or add a note**: click the pencil button beside the file; the **Rename or add a
   note** dialog opens. Keep the file's ending: `dieline.pdf` can become `ZZ dieline rev B.pdf`
   but not `dieline.png`.
4. **Delete**: click the bin button beside the file, then **Delete file**. It's gone for good;
   upload it again to get it back. The record's [History](record-history.md) says who deleted it
   and when.

## CAD and artwork

On items, quotes, jobs, purchase orders, design requests and dies and plates, a file can be marked as a die's
**CAD** or a plate's **Artwork** with its **Revision**: the pencil opens **Change file**, with
**What it is**, **Revision** and **Approved**. A DXF, DWG, ArtiosCAD or CFF2 file uploaded there is
marked as a CAD by itself, not yet approved. **Approve** on a file approves it (your name and the
date are kept). The latest approved is **Current**; ones approved before it, or added before it
was approved, are **Old revision: don't use**. A file copied from another record says where from
("From item ZZ0001"). See
[CAD and artwork revisions](../purchasing-stock/tooling-to-order.md#cad-and-artwork-revisions).

## Good to know

- Each file shows its name, size, who uploaded it and when, and its note.
- Files can be up to 90 MB. Most office, picture, PDF, email (.eml, .msg), CAD and artwork files
  (.dxf, .dwg, .ai, .eps, ArtiosCAD .ard, .acd and .a3d, .cf2) and .zip are accepted.
- Who sees files: items and jobs need only the area's view, so operators can read artwork at
  the machine. Files on customers, quotes, orders, BOLs, customer returns, trips and CRM
  tasks can carry addresses and prices, so
  they also need the right to see contact details: Shop floor users don't see them.
- An item imported from the old quotes has an **Original quote** panel above its files: the old
  docket, letter and CAD it was read from. They can show costs and margins, so only staff who see
  prices and contact details see, open or add them; Shop floor, Production and Purchasing users
  don't, and they never appear on the shop floor's job screen
  ([Check an AI-converted item or quote](../estimating/check-an-ai-conversion.md)).
- Who changes them: whoever can edit that kind of record (sales for customers, quoting for
  quotes and items, orders for orders, production for jobs, `tooling.edit` for dies and plates,
  purchasing for POs, suppliers, goods receipts, supplier invoices and returns to suppliers,
  shipping for BOLs, customer returns and trips, sales for CRM tasks). Accounts can also add
  files to a supplier invoice, an Outside designer to a design request, and whoever keeps dies and plates (`tooling.edit`) can add files to an item, such as its CAD, without changing or deleting
  the item's other files. Seeing a supplier invoice's files needs `costs.view`. Files on dies
  and plates need only `tooling.view` to see.
- The signed proof of delivery has its own panel on the BOL.
- An item's link documents ("remind on job sheet") are on the same tab, above its files, and count
  on it too. They point at a copy kept elsewhere; a file here is the copy itself.

## Coming from the old system

The old system attached documents to specs (`PCKt001g`). RL One keeps files on every main record, and keeps an item's documents as links as well.

## Related

- [A record's tabs](record-tabs.md)
- [A record's History](record-history.md)
- [Who sees prices, costs and contact details](prices-costs-and-contact-details.md)
