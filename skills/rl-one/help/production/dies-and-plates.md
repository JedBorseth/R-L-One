---
title: Dies and printing plates
summary: Find a cutting die or printing plate set, where it is kept and its condition, and add or edit one in the tooling register.
screens: ["/tooling/dies", "/tooling/plates"]
roles: [production, shopfloor, manager, admin, readonly]
---

# Dies and printing plates

The tooling register has one entry per physical die or plate set: its number, where it is kept,
its condition, when a job last used it, and the items that use it.

## Where

Production → Dies and plates → **Dies**, or Production → Dies and plates → **Printing plates**. Needs `production.view` to look;
`production.edit` (Production / Planning, Manager, Admin) to add, edit or retire.

## Find a die or plate

1. Type in **Search**: number, description or location.
2. Pick a **Condition** (Good, Worn, Damaged, Retired), or tick **Include retired**.
3. Read **Location** to find it. **Items** lists the items that name it.

Columns: Number, Description, Type (dies) or Colours (plates), Size, Location, Condition,
Last used, Items, **Bought** (the tooling PO it was last bought on, "on order" until it
arrives, and, if you see costs, what it cost against what customers were charged).

## Add a die or plate

1. Press **New die** (or **New plate**).
2. **Die number** / **Plate number**: the number marked on it, e.g. ZZ-0310.
3. Dies: **Die type** (Flatbed, Rotary, Jumbo). Plates: **Colours**, separated by commas (up to 6).
4. **Description**, **Length (in)**, **Width (in)** (e.g. 48.5), **Number up**.
5. **Location** (e.g. "Shelf 12 B"), **Made by**.
6. **Condition** and a **Condition note** (e.g. "Nicks on the rule").
7. Press **Add die** (or **Add plate**).

## Edit one

Press **Edit** on the row, change it, press **Save**. Use this to record a move or a change in
condition.

## Link a plate's colours to inks

Press **Inks** on a plate's row. For each colour, pick the [ink](../purchasing-stock/ink.md) it
prints with (a colour not linked yet suggests the ink of the same name), then press **Save inks**.
Linking needs `production.edit`. Jobs for items on the plate then show whether their ink is in:
**Ink to order** or **Ink on order** on planning cards, the jobs list, the job page and the tablet,
and [Ink to order](../purchasing-stock/ink-to-order.md) proposes what they need. Add the colours
to the plate first (Edit) if it lists none.

## Bought on a tooling PO

A die or plate set bought on a [tooling PO](../purchasing-stock/tooling-to-order.md) goes in the
register by itself when the PO line is received: a new one under the number on the line, a
replacement or spare renews the one it names (back to Good, its maker the supplier). Its items
are set to name it. Open it with **Edit** to see **Purchases**: each PO with its supplier,
date, status, **cost** and the **charge** billed to the customer, the difference, and the files
(CADs, artwork) that went to the maker with it. Cost and charge need `costs.view`.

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
- [Print job sheets](print-job-sheets.md)
- [Tooling to order and tooling POs](../purchasing-stock/tooling-to-order.md)
- [Ink](../purchasing-stock/ink.md)
