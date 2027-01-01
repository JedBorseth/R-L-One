---
title: Flutes
summary: The flute types with their glue flap, thickness, stack height, board flutes, take-up and end cell difference; adding and editing one.
screens: ["/setup/flutes"]
roles: [manager, admin, estimating]
---

# Flutes

The corrugation types RL One knows (B, C, E, BC double wall…). A flute gives new items their
glue flap and tells partitions and stacking how thick the board is.

## Where

Setup → Board and styles → **Flutes** (Setup starts folded in the sidebar). Needs `setup.view` to look;
**New flute** and **Edit** need `setup.edit` (Manager, Admin).

## What it shows

| Column | What it is |
| --- | --- |
| Code | The flute code (`B`, `C`, `BC`). |
| Description | Its name. |
| Glue flap | The glue tab new items of this flute take, in inches. |
| Thickness | The board's thickness, in inches. |
| Stack height | How many blanks make one stack. |
| Board flutes | The flutes in the board (`B C` for a double wall). |
| Take-up | Used for partitions. |
| End cell | The end cell difference partitions use (from – to, in inches). |
| Status | Live or inactive. |

## Add or change a flute

1. Click **New flute**, or **Edit** on a row.
2. Fill in **Code**, **Description**, **Glue flap (in)**, **Thickness (in)**, **Stack height**,
   **Board flutes** (e.g. `B C`), **Take-up**, **End cell from (in)** and **End cell to (in)**.
3. Untick **Active** to stop offering a flute without removing it from old records.
4. Save.

## Good to know

- The allowances a flute adds to each box dimension, and its caliper for the quote engine, are
  on Setup › Quoting rates (Flute allowances), not here.
- If someone else changes the flute while you have it open, a note shows their value beside yours for a
  box you both changed: keep what you typed or take theirs. Anything else they changed comes in by itself.
- Styles are kept per flute: a new flute needs its styles ([Copy a style](add-a-style.md)).
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Flutes (`PCKm014`).

## Related

- [Styles](styles.md)
- [Box sizes, blanks and scores](box-geometry.md)
