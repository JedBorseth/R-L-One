---
title: Item flags
summary: Small coloured flags that show what kind of product an item is (Box, Pad, Die Cut, Partition…) next to items, quotes, order lines and jobs; setting them up, and giving an item flags of its own.
screens: ["/setup/item-flags"]
roles: [manager, admin, estimating, sales]
---

# Item flags

A small coloured dot next to an item says what kind of product it is at a glance, the way the
coloured labels on the shop's Trello boards do: **Box** yellow, **Pad** pink, **Die Cut**
green, **Partition** blue, **Laminated** purple. An item can have more than one flag, and
different flags can share a colour.

## Where

Setup → Board and styles → **Item flags** (Setup starts folded in the sidebar). Needs
`setup.view` to look; **New flag**, **Edit**, **Delete** and the type toggles need `setup.edit`
(Manager, Admin).

## Add or change a flag

1. Click **New flag**, or **Edit** on a row.
2. Type a short **Name** (up to 30 letters; no two flags may have the same name).
3. Pick a **Colour** from the palette. Two flags may use the same colour.
4. Click **Add flag** (or **Save**).

**Delete** takes the flag off every item type and every item that has it.

## Give a flag to an item type

**Flags by item type** lists every quote sheet type (Slotted boxes, Pads, Trays, 5-panel wraps,
Specialty boxes, Die cut, Partitions, Sheeter & laminating, Rolls, Laminated, Custom laminated, Kitted,
Custom). Click a flag on a type's row to give it to that type; click it again to take it off.
Every item of that type shows the flag straight away. A type can have up to six flags.

What type an item is:

1. the quote sheet its latest costed version was costed on ([Cost an item](cost-an-item.md));
2. else the quote sheet of its latest quote;
3. else what its style is drawn as (a slotted, tray, wrap, pad or die-cut style).

An item none of these covers (most items brought over from the old system with a custom style)
has no type, so it shows only the flags given to it on its own page.

## Give one item extra flags

On the [item page](item-page.md), click **Flags** beside the item number (needs `estimating.edit`:
Sales / CSR, Order desk, Quoting, Manager, Admin). Click a flag to add it to this item or take it
off. The flags its type gives it show as *from its type*; change those on this setup page.
**Printed** is not given to any type at the start, so add it to printed items here.

## Where flags show

The dots appear, with each flag's name when you hover over it:

- **Items list** and the **item page** heading;
- **Quotes** list (a quote takes the flags of its own quote sheet type);
- a **sales order**'s lines and the **Order schedule**;
- the **Production** jobs list and the **job page** heading;
- the **planning board** cards and their hover cards;
- the dashboard's **Most overdue jobs** and **Most overdue order lines**;
- the **shop floor tablet**: the machine's job list (dots) and the open job (larger, with each
  flag's name, since a tablet has no mouse to hover with), and **Up next**;
- the printed **job sheet** and the **production tag**: names with their dots, so they read in
  black and white;
- shipping screens: the **Shipping** screen's ready lines, **Delivery requirements**, the
  **Balance list** (on screen, not when printed), a **draft BOL**, a **BOL's page** and
  shipped lines. The printed BOL that goes to the customer does not show them.

An item with no flags shows nothing: no dot and no gap.

## Coming from the old system

The old system has nothing like it: this follows the coloured labels on the shop's Trello
boards (Trello card 70).

## Good to know

- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Related

- [Item page](item-page.md)
- [Items list](items-list.md)
- [Styles](styles.md)
