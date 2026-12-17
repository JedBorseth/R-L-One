---
title: Files on a record
summary: Upload, open, rename, note and delete files (artwork, dielines, customer POs, photos) on customers, quotes, items, orders, jobs, POs, suppliers and BOLs.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Files on a record

Keep the files that go with a record on the record itself: artwork, dielines and drawings,
customer POs, letters, photos and PDFs.

## Where

The **Documents** tab on a customer, item, sales order, job, purchase order, supplier or BOL, under
the record's header. It is tinted and shows how many documents there are, so you know without
opening it ([A record's tabs](record-tabs.md)). On a quote, the **Files** panel is at the bottom of
the page.

## Steps

1. **Upload**: click **Upload files** and pick one or more, or drag them onto the panel.
2. **Open**: click the file's name. PDFs and pictures (JPG, PNG, GIF, WebP) open in place; other
   files download. The download button beside it saves any file.
3. **Rename or add a note**: click the pencil button beside the file; the **Rename or add a
   note** dialog opens. Keep the file's ending: `dieline.pdf` can become `ZZ dieline rev B.pdf`
   but not `dieline.png`.
4. **Delete**: click the bin button beside the file, then **Delete file**. It's gone for good;
   upload it again to get it back.

## Good to know

- Each file shows its name, size, who uploaded it and when, and its note.
- Files can be up to 90 MB. Most office, picture, PDF, email (.eml, .msg), CAD and artwork files
  (.dxf, .dwg, .ai, .eps, ArtiosCAD .ard, .cf2) and .zip are accepted.
- Who sees files: items and jobs need only the area's view, so operators can read artwork at
  the machine. Files on customers, quotes, orders and BOLs can carry addresses and prices, so
  they also need the right to see contact details: Shop floor users don't see them.
- Who changes them: whoever can edit that kind of record (sales for customers, quoting for
  quotes and items, orders for orders, production for jobs, purchasing for POs and suppliers,
  despatch for BOLs).
- The signed proof of delivery has its own panel on the BOL.
- An item's link documents ("remind on job sheet") are on the same tab, above its files, and count
  on it too. They point at a copy kept elsewhere; a file here is the copy itself.

## Coming from OrderlineBOX

OrderlineBOX attached documents to specs (`PCKt001g`). RL One keeps files on every main record, and keeps an item's documents as links as well.

## Related

- [A record's tabs](record-tabs.md)
- [A record's History](record-history.md)
- [Who sees prices, costs and contact details](prices-costs-and-contact-details.md)
