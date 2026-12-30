---
title: Styles
summary: Box styles per flute, with their FEFCO blank layout, components and the standard route new items copy.
screens: ["/setup/styles", "/setup/styles/$styleId"]
roles: [manager, admin, estimating]
---

# Styles

A style is a box design family (0201 RSC, 0200 HSC, 0203 FOL, trays, pads, die cut…), kept once
per flute. An item's style decides how its blank and scores are worked out and which route steps
it starts with.

## Where

Setup → Board and styles → **Styles**. Needs `setup.view` to look; **New style**, **Edit style**, **Copy style**
and **Edit route** need `setup.edit` (Manager, Admin).

## The list

Filter by **Flute**, tick **Include retired**. Columns: Style (number), Flute, Description,
Flags, Min job value, Status. Click a style to open it.

## A style's page

- **Settings**: description, blank layout, dimensions mode and the rest (below).
- **Components**: the pieces one box is made of. None listed: the style is one piece.
- **Standard route**: the steps new items of this style copy, each with its **Conditions**.
  **Edit route** changes the steps (machine, operation, done by, set-up, speed, operators).

## Style settings (Edit style / New style)

| Field | What it does |
| --- | --- |
| Style number, Flute | The style is one row per number and flute (`201` on `C`). |
| Description | Its name. |
| Minimum job value | Kept from the old system. |
| Blank layout (FEFCO) | 0201 Regular slotted (RSC), 0200 Half slotted (HSC), 0203 Full overlap (FOL), Sleeve (no flaps), Tray, 5-panel wrap, Pad, or Die cut (blank from the CAD). None: the blank is keyed by hand. |
| Dimensions | **Calculated blank and scores**, **Calculated blank, manual scores**, or **Manual blank and scores**. |
| Percentage of flat, Pallet stack factor % | Kept from the old system. |
| Components | Up to five pieces with a quantity each; a two-piece box is one component of quantity 2. |
| Live | Untick to retire: retired styles stay on existing items but are no longer offered. |

## Route step conditions

A new item copies a standard route step only when its design meets every condition on it:
**Cost centre**, **Join type**, **Print type**, **Component**, **Stock board**, **Die cut**,
**Case maker** and **Only with hand holes**. Click **Conditions** on a step to change them and
**Save step**.

## Good to know

- If someone else saved the style's route while you had it open, yours is refused so theirs isn't
  lost: close the editor and open it again to see their steps.
- Set-up minutes and speeds can't be minus, and operators are whole people.
- Changing a style's route changes new items only; existing items keep their own route.
- RL One works the blank out from the FEFCO layout and the flute allowances on Quoting rates,
  the same way a quote does, so an item's blank matches its quote.
- FEFCO styles the engine doesn't draw yet (such as 0204) have no layout: key their blanks.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Styles (`PCKm003`). The old system worked blanks out from per-style formulas; RL One uses
FEFCO layouts and one allowance chart per flute, and stores no formula language.

## Related

- [Add a style](add-a-style.md)
- [Flutes](flutes.md)
- [Box sizes, blanks and scores](box-geometry.md)
