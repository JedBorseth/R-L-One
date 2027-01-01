---
title: Die types
summary: Keep the list of die types (Flatbed, 66" Rotary, Pioneer) the die form offers: add, rename, reorder and retire them, and set how long dies and plates are kept.
screens: ["/setup/die-types"]
roles: [manager, admin, production, readonly]
---

# Die types

The types a cutting die can be. The **Die type** box on a die (and on a die bought on a tooling
PO) offers these, in this order.

## Where

Setup → Machines and rates → **Die types**. Needs `setup.view` to look; `setup.edit` (Manager,
Admin) to change.

The list shows each type, how many dies in use have it, and whether it is **Active** or
**Retired**.

## Steps

- **Add a type**: press **New die type**, type its name (e.g. `Pioneer`), press **Add die
  type**. It goes to the end of the list.
- **Rename**: press **Rename** (or click the row), change the name, press **Save**. Every die
  of that type shows the new name at once.
- **Reorder**: press the up and down arrows to move a type. The die form lists them in this
  order.
- **Retire**: press **Retire**. When dies have the type it says how many and asks first. A retired type stays on the dies that already have it, marked
  "(retired)" on their form, but can't be picked for another die. **Bring back** makes it
  pickable again.

## How long dies and plates are kept

**Keeping dies and plates**, under the list: type **Keep after last run (months)** (1 to 120; 24 to
start with) and press **Save keep time**. **Disposal list** on
[Dies and Printing plates](dies-and-plates.md) lists those no job has run with for that long. Nothing
is retired by itself. Needs `setup.edit`.

## Good to know

- Two types can't share a name (ignoring capitals).
- A type can't be deleted, only retired, so no die loses its type.
- RL One started with Flatbed, 66" Rotary (the old "Rotary") and Pioneer. Jumbo is retired:
  dies already typed Jumbo keep it.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Related

- [Dies and printing plates](dies-and-plates.md)
- [Machines](machines.md)
