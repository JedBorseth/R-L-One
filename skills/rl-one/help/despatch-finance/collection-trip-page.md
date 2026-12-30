---
title: A collection trip
summary: One collection trip: its lines in calling order, quantities and pallets, its status, the collection sheet (the trip's or one supplier's) and booking in.
screens: ["/trips/collections/$tripNo", "/trips/collections/$tripNo/print"]
roles: [purchasing, manager, admin]
---

# A collection trip

## Where

Collection trips → click the trip. Needs `despatch.view`; changes need `despatch.edit`.

## What's on it

- Truck, Driver, Leaves ("First departure" if not set), Pallets (against the truck's),
  Suppliers, Collections and Area.
- **Collections**: the PO lines in the order the truck calls, each from its PO's supplier
  address. On each: move up or down, the quantity to collect (empty means all that is left),
  pallets, pallet types (**Clear types**) and a button to take it off.
- **Documents**, **Comments** and **History** tabs beside **Details**
  ([A record's tabs](../general/record-tabs.md)).
- **Book in**: once the trip has left, **Receive from …** per supplier opens goods-in.

## Steps

1. Order the lines and set quantities ("collect 600 of the 1,000") while the trip is Planned.
2. **Collection sheet** opens the driver's sheet as a one-page PDF: suppliers in calling order,
   what to collect, pallets and a column for who handed it over. **Print** prints it;
   **Download PDF** saves it. When the truck calls at more than one supplier, **Sheet for** on
   the print page picks one supplier's own sheet: only what the truck collects from them.
   **Whole trip** goes back. A long sheet prints smaller to stay on one page.
3. **Truck has left** when it goes (the trip is locked). **Back to planned** to change it.
4. **Back with the goods** marks it Done: every line records what it collected and becomes
   Collected if nothing is left. **Not back yet** reopens it.
5. Book the goods in on goods-in with **Receive from …**.

## Good to know

- A line's pallets: its pallet types' total, else pallets set by hand, else the quantity over
  the item's pallet quantity (at least one). Weight isn't counted.
- If a trip collected only part, the rest goes on another trip from the schedule.
- A trip with nothing to collect can't leave; only a Planned trip can be deleted.

## Related

- [Collection trips](collection-trips.md)
