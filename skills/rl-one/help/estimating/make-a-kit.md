---
title: Make an item a kit
summary: List the items and bought-in parts that go into one kit, so ordering the kit makes or buys each component.
screens: ["/specs/$specNo"]
roles: [estimating, sales, manager, admin]
---

# Make an item a kit

A kit is sold as one item and made of other items and bought-in parts: a box with its
partitions and pads, or boxes packed together. Ordering the kit raises a job for each component
you make, proposes the bought-in parts to the buyer, and a kit job to assemble them.

## Where

On the item page, the **Kit components** panel → **Add components** (or **Edit components** on a
kit). Needs `estimating.edit`, on the latest version while pending or unapproved.

## Steps

1. Click **Add components**.
2. For each item in the kit, **Add component**: type its number, or part of its name, description or
   the customer's reference, and pick it from the list. Set how many go in one kit
   (**Per kit**), with optional **Notes**. A component must already be an item (convert its own
   quote first).
3. For something you buy rather than make, **Add bought-in part**: the list of parts opens, ready
   to type in. Pick the part, how many per
   kit, its cost (**$ each**), its usual supplier (or **No usual supplier**), and buying terms
   (**Min. order**, **Overs %**, **$ set-up**).
4. Click **Save components**.

The panel then lists each component, one line each, with its quantity per kit and free stock
(and, for a kit with bought-in parts, its supply, supplier, cost each, minimum, overs and
set-up), and (with `costs.view`) a **Kit cost** table: components and assembly labour per kit at each break.
Assembly labour there is at the machine's own labour rate (**Setup › Machines**), not the quote's. A machine
with no rate is named under the table, and its labour counts as nothing until one is set. A step a
supplier does is left out, and so is what the supplier charges for it.

## Good to know

- A kit item still needs its own price breaks and approval; an order takes only approved
  components.
- A kitted quote converts into a kit: the convert dialog starts from the parts it was priced on. A multi-line
  custom quote converts into a kit of one item per piece, and so does a custom quote with one
  board line at more than one piece per unit. A partition is one item, never a kit.
- The kit job's **assembly labour** per kit shows only with `costs.view`; other staff see "hand
  assembled". When it is $0.00 because a machine has no labour rate, the order and the job name the
  machine under it, as the item does.
- An item used in a kit shows "A component of …" on its own page.
- When the kit is ordered, free stock of a component is held for the kit job first; the rest is
  made or proposed to buy. The kit job assembles the kits into stock.

## Coming from the old system

The old system listed a spec's components on the spec (`PCKt001db`) and offered component orders at
Create Order. RL One makes each component its own job, tied to the kit job.

## Related

- [Turn a won quote into an item and order](convert-a-quote.md)
- [Item page](item-page.md)
