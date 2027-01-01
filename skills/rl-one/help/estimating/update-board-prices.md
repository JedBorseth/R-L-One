---
title: Update board prices
summary: Load a supplier's new price list into its price book (paste from Excel or type), add a book for a new supplier, restore an old version, then recost items.
screens: ["/setup/board-prices", "/specs/recost"]
roles: [manager, admin]
---

# Update board prices

When a board supplier sends a new price list, update its price book so new quotes and item
costing use it. Needs `rates.edit` (Quoting, Manager, Admin).

## A new list from an existing supplier

1. Setup → Board and styles → **Board prices**, click the supplier's book.
2. In Excel, select the price block: grade names in the first column, one column per tier in the
   same order as the book. Copy it.
3. In the book, **Paste new prices**, paste into the box, and set the **New effective date**.
4. Check the preview: each grade and tier, old and new price and the change. Rows it can't match
   to a grade are flagged "not matched"; tick **Add unmatched rows as new grades** to add them.
   Blank cells become "price on request".
   A price below zero, or one that can't be read (12,50), is listed by grade and tier, and
   nothing can be applied until it is put right in the box.
5. Click **Apply and save**. The book is saved with the new prices; the old version goes to
   its **History**.
6. Check the **Adders** and **Tiers & rules** tabs for anything else on the list that changed,
   and **Save prices** (with a reason) if you change them.

Typing instead of pasting works the same way: change the cells on **Base prices** and save.
A cell you typed something in that can't be read, or a price below zero, turns red and keeps what you
typed. **Save prices** and the book's other tabs then go to that cell and say what is wrong with it,
until you put it right or press **Discard**.

## Prices that start later

Give the new list a date after today (**New effective date** when you paste, or **Effective date**
under **Supplier details and notes**) and save. The book keeps today's prices until then, and quotes
use the new ones from that day by themselves.

- The book shows **Prices waiting for their date**. **Open and edit** shows them in place of
  today's, to change or to move to another date; **Remove** drops them.
- Moving them to today or earlier puts them in now.
- A new book dated ahead reads **Starts** and its date, and is not used until then.

## Which items and quotes it hurts

On the book, the **Margins** tab lists the items and open quotes whose margin falls under a target
because of the last price change, or, while you have waiting prices open, because of those. Each is
costed at both prices and shown at its worst quantity, at the price it sells at now. The target
starts at the margin quotes must reach; type another in **Margin under**, or empty the box to see
every margin that falls. Needs `costs.view` and `prices.view`.

## A new supplier

1. Click **New book**.
2. Fill in **Code**, **Supplier name**, **Currency** (CAD or USD), **Prices effective**, the
   **Tiers** (or "One tier for every order size") and any **Notes from the price list**.
3. Click **Create book**. Prices start empty: **Add grade** for each grade (Grade, Name as on the price list,
   Wall, Outside liner, Flutes, Paper combo, Supplier code), then paste or type the prices.
4. Set **Linked supplier (for POs)** so the book ties to the supplier account.
5. **Save prices**.

## Undo a change

On the book's **History** tab, click **Restore** on an earlier version, give a reason and
**Restore this version**. The version it replaces is kept too.

## Afterwards

- Items costed on the quote engine don't change by themselves: run [Recost
  items](recost-items.md) for the pending and unapproved ones.
- Approved and live items keep their prices; raise customer prices with a customer increase
  (Sales → Price increases).
- To raise a book by a % instead of loading a list, use a supplier increase on Sales → Price
  increases.

## Related

- [Board price books](board-price-books.md)
- [Recost items](recost-items.md)
