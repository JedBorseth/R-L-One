---
title: Flag a die or plate for repair
summary: Mark a die or plate set Needs repair with what is wrong, so every order and job that uses it warns about it, then clear it with Repaired or a repair PO.
screens: ["/tooling/dies", "/tooling/plates", "/tooling/to-order"]
roles: [production, purchasing, manager, admin]
---

# Flag a die or plate for repair

When a die or plate set is damaged, flag it **Needs repair** and say what is wrong. Until it is
fixed, every open order and job for an item that uses it warns about it, so the repair is done
before the job runs.

## Where

Production → Dies and plates → **Dies** (or **Printing plates**). Flagging and clearing need
`tooling.edit` (Order desk, Production / Planning, Outside designer, Manager, Admin). Anyone
with `tooling.view` sees the flag; the warnings on jobs show to anyone who sees the job.

## Flag it

1. Find the die or plate set (type its number in **Search**).
2. Press **Edit** on its row, then **Needs repair** at the bottom left of the window.
3. Under **What needs repairing**, say what is wrong (e.g. "Rule broken on the back panel").
4. Press **Flag for repair**.

The **Repair** column now shows a red **Needs repair** badge with the note, and **Flagged** and
**Flagged by** when it was flagged and by whom. Tick **Needs repair** above the list to see only the flagged ones.

## Where it shows

The flag shows wherever an open order or job needs that die or plate set: an open order line to
make for an item whose version names it (its die or print reference), or that line's open job.
It shows whether the order came in before or after the flag was set.

- **The sales order**: a red warning at the top, "Die ZZ-101 needs repair: Rule broken", with
  the lines and jobs that need it.
- **The job page**: the same warning, and a "Die ZZ-101 needs repair" badge in the header. The
  badge also shows on planning cards, the jobs list and the shop floor tablet.
- **Tooling to order → Repairs**: one row per flagged die or plate set that orders need, with
  what is wrong, the orders and jobs waiting (soonest due first) and its repair PO.
- **Waiting on you → Tooling to repair**: how many of those have no repair PO yet, on the
  Overview, Production and Purchasing dashboards, for people who raise POs
  (`purchasing.edit`). It opens Tooling to order → Repairs.

A flagged die or plate no open order needs shows only on the Dies or Printing plates list.

## Send it out for repair

On **Tooling to order → Repairs**, press **Create repair PO** on its row (needs
`purchasing.edit`):

1. Check the **Supplier**. It starts as whoever supplied this die or plate set last.
2. Type the **Price** if you have it, and when it is **Due back**.
3. Press **Raise repair PO**. The PO opens with one line, "Repair cutting die ZZ-101: Rule
   broken", for the items that need it. Print or send it with the tool.

The row then shows the PO, and the order and job warnings say it is on that PO. Jobs for its
items also show "Die on order". You can also add a repair line to any tooling PO: under **What it
buys**, pick **Repair of a die** (or **Repair of plates**) and the tool.

## Clear it

- **Repaired**: on its row in the Dies or Printing plates list, or on
  Tooling to order → Repairs. Say what was done (optional) and press **Repaired**. Every warning
  goes.
- **A repair PO comes back**: [receiving](../purchasing-stock/receive-goods.md) its line clears
  the flag by itself, puts the tool back in **Good** condition and keeps its maker.
- **A replacement comes in**: receiving a replacement PO line for it clears the flag too.
- **Retiring** the die or plate set clears it.

Each flag stays in the tool's **Repairs** history: press **Edit** on its row to see when it was
flagged, what was wrong, and when and how it was put right.

## Good to know

- One flag per die or plate set. **Needs repair** isn't offered while it is flagged; clear it
  first.
- A retired die or plate can't be flagged.
- The flag is separate from **Condition** (Good, Worn, Damaged): a Damaged die isn't flagged
  unless someone flags it.

## Coming from the old system

The old system had no repair flag: the Forme List (`PCKe021`) only had a free-text condition. See
docs/departures.md, "Dies and plates can be flagged for repair".

## Related

- [Dies and printing plates](dies-and-plates.md)
- [Tooling to order and tooling POs](../purchasing-stock/tooling-to-order.md)
- [The job page](job-page.md)
- [Waiting on you](../general/waiting-on-you.md)
