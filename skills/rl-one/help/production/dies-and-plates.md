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
Last used, Items.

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
