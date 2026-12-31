---
title: Dies and printing plates
summary: Find a cutting die or printing plate set by number or size, where it is kept, its condition and how many jobs ran with it, list the ones not used for years, add or edit one, keep its CAD and PDF files, and link it to items.
screens: ["/tooling/dies", "/tooling/plates"]
roles: [production, shopfloor, manager, admin, readonly]
---

# Dies and printing plates

The tooling register has one entry per physical die or plate set: its number, where it is kept,
its condition, when a job last used it, and the items that use it.

## Where

Production → Dies and plates → **Dies**, or Production → Dies and plates → **Printing plates**.
Needs `tooling.view` to look; `tooling.edit` (Order desk, Production / Planning,
Manager, Admin) to add, edit or retire.

## Find a die or plate

1. Type in **Search**: number, description or location, or an item number or customer whose items
   use it.
2. Pick a **Condition** (Good, Worn, Damaged, Retired), tick **Needs repair** for the ones
   flagged for repair, or tick **Include retired**.
3. To find one by size, type it in **Size (in)**: `12 x 8` finds a die of about that size, and the
   dies of items about 12 × 8 inside; `12 x 8 x 4` adds the item's depth. Each side can be an inch
   out, and the first two can be either way round. Fractions are fine (`12 1/2 x 8`).
4. Read **Location** to find it. **Items** lists the items that name it.

Columns: Number, Description, Type (dies) or Colours (plates), Finished size (W × L) or Size,
Location, Condition, **Condition note**, Last used, **Jobs run** (jobs in RL One that ran with
it; the old system's are not counted), **Items** (the newest item that uses it;
**+2 more** opens its Files window, which lists them all), those items' Customer, Style and Board
("+1" when they differ), **Files** (a paperclip with how many files it has), and **PO** (the
tooling PO it was last bought on, "on order" until it arrives). If you see costs, **Cost** is what
it cost, **Charged** what customers were charged for it, and **Difference** the two compared.
**Retired** (the date) shows when a retired one is listed. When one is flagged for repair,
**Repair** shows a red **Needs repair** badge and what is wrong, with **Flagged** and
**Flagged by**. Click a heading to sort by it. On a narrower screen a note under the list names
the columns left out; **Show them** brings them back.

## What the list is short of

A yellow note above the list says when items name dies (or plates) that aren't on it. Click it for
the numbers, each with its items: a job for one of them can't say where its die is kept. Add the die
under that number and the item finds it, or correct the number on the item. With no filter on, the
note also counts the ones no item names and the ones with no size.

## Find ones to scrap

Press **Disposal list**, top right. It lists the dies or plates no job has run with for as long as we
keep them (2 years to start with; Manager and Admin change it on [Die types](die-types.md)) and that
no open order or job needs. Pick another time under **Not used in** (6 months to 5 years). One never used counts from the day it was added.
Sort by **Last used** or **Jobs run**, check with the customer, then press **Retire** on the row
([Retire a die or plate](retire-a-die-or-plate.md)).

## Add a die or plate

1. Press **New die** (or **New plate**).
2. **Die number** / **Plate number**: the number marked on it, e.g. ZZ-0310.
3. Dies: **Die type** (Flatbed, 66" Rotary, Pioneer, or whatever [Die types](die-types.md)
   lists). Plates: **Colours**, separated by commas (up to 6).
4. **Description**. A die has **Finished size width (in)**, **Finished size length (in)** (e.g. 48.5) and
   **Number up**: the die's overall cut size, every piece included, not the sheet it runs on.
   Naming the die on an item fills in the item's finished size and number up
   ([Die-cut sheet sizes](../estimating/die-cut-sheet-sizes.md)). A plate has **Length (in)** and
   **Width (in)**.
5. **Location** (e.g. "Shelf 12 B"), **Made by**.
6. **Condition** and a **Condition note** (e.g. "Nicks on the rule").
7. Press **Add die** (or **Add plate**).

## Edit one

Press **Edit** on the row, change it, press **Save**. Use this to record a move or a change in
condition. If someone else changed or retired it while you had it open, your save is refused:
close the window and open it again to see it as it is now.

## Needs repair

Press **Edit** on the row, then **Needs repair** at the bottom of the window, and say what is
wrong. With changes not saved yet it asks **Discard changes?** first: **Save** them, then flag
it. Every open order and job for an item that uses it then warns about it until someone
presses **Repaired** on its row (or a repair PO for it is
received). See [Flag a die or plate for repair](die-or-plate-repairs.md). **Edit**
shows its **Repairs** history.

## Link a plate's colours to inks

Press **Inks** on a plate's row. For each colour, pick the [ink](../purchasing-stock/ink.md) it
prints with (a colour not linked yet suggests the ink of the same name), then press **Save inks**.
Linking needs `tooling.edit`. Jobs for items on the plate then show whether their ink is in:
**Ink to order** or **Ink on order** on planning cards, the jobs list, the job page and the tablet,
and [Ink to order](../purchasing-stock/ink-to-order.md) proposes what they need. Add the colours
to the plate first (Edit) if it lists none.

## Files: CAD drawings, PDFs and photos

Press the paperclip in the **Files** column to open the die's or plate's files.

1. Press **Upload files**, or drop files on the panel. CAD drawings (DXF, DWG, ArtiosCAD ARD,
   CFF2, AI, EPS), PDFs and pictures (JPG, PNG) are all fine, up to 90 MB each.
2. The eye opens a PDF or picture in place; the arrow downloads any file. The pencil renames a
   file or adds a note, the bin deletes it (RL One asks first).

Each file can be marked as the **CAD** or **Artwork** with its **Revision** and approved; the
latest approved is **Current**, older ones are marked **Old revision: don't use**
([CAD and artwork revisions](../purchasing-stock/tooling-to-order.md#cad-and-artwork-revisions)).
A die or plate set received on a tooling PO gets the PO's files by itself, its CAD included.

Anyone with `tooling.view` sees and downloads the files; `tooling.edit` (Order desk, Production /
Planning, Manager, Admin) uploads, renames and deletes them. The files belong to
that one die or plate set: a retired die keeps its own, and a new die given the old number starts
with none. Every item that names the die or plate shows its files on the item's **Documents** tab.

**History** at the bottom of the window says who changed the die or plate, and when.

## Link it to an item

The same window lists **Items that use it**: every item whose die reference (or print
reference, for a plate) is this number.

- **Link an item**: type the item number and press **Link item**. The item's current version
  gets this number as its die or print reference, replacing what it had.
- **Unlink** takes it off that item (clears its reference).

Both need `tooling.edit`. A retired die or plate can't be linked; put it back in use first.

## Bought on a tooling PO

A die or plate set bought on a [tooling PO](../purchasing-stock/tooling-to-order.md) goes in the
register by itself when the PO line is received: a new one under the number given, on the shelf
the receiver gives, with the PO line's number up and size; a replacement or spare renews the one
it names (its maker the supplier). The files that went to the maker with the PO are put in its
Files. Its items are set to name it. Open it with **Edit** to see **Bought on**: each PO with its
supplier, date, status, **When it arrived** (whether it matched the CAD or artwork, and what
didn't), **cost** and the **charge** billed to the customer, and the difference. Cost and charge
need `costs.view`. One that didn't match its CAD is flagged **Needs repair** until it is sorted.

## Good to know

- An item names its die or plate by number (its die or print reference). The register matches
  them, ignoring case and spaces.
- The location prints on the job sheet, in the DIE CUT and PRINTED bands, so the floor can find
  the tool before the run.
- The location can also be set from the item's Tooling panel (see the Quoting help).

## Coming from the old system

Replaces the Forme List (`PCKe021`) and Stereo List (`PCKe022`). The old system kept one row per
item; RL One keeps one per physical tool, so a die used on three items is one entry.

## Related

- [Retire a die or plate](retire-a-die-or-plate.md)
- [Flag a die or plate for repair](die-or-plate-repairs.md)
- [Die types](die-types.md)
- [Files on records](../general/files-on-records.md)
- [Print job sheets](print-job-sheets.md)
- [Tooling to order and tooling POs](../purchasing-stock/tooling-to-order.md)
- [Ink](../purchasing-stock/ink.md)
