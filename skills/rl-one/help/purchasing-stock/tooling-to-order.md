---
title: Order dies and plates (Tooling to order and tooling POs)
summary: Create a tooling PO from a row (or several ticked rows) for the new dies and print plates won quotes need, with the supplier on file, send the CADs and artwork with it, receive it into the register, and compare its cost with the customer's charge.
screens: ["/tooling/to-order"]
roles: [purchasing, manager, admin, estimating, accounts, readonly]
---

# Order dies and plates (Tooling to order and tooling POs)

Steel dies and print plates are bought on a **tooling PO**, a purchase order of their own. A
line buys one die or plate set: a new one, or a replacement or spare of one in the register.
When it arrives, receiving the line puts the tool in the register and on its items.

## Where

Purchasing → **To order** → **Tooling** (a tab of [To order](to-order.md)). Needs `purchasing.view` to look; raising a PO and dismissing
need `purchasing.edit` (Purchasing / Stores, Manager, Admin). Costs and charges need
`costs.view`.

## Where the list comes from

A quote ticked **New die needed** or **New print plate needed** (with the plate colours) in its
Tooling section ([The quote editor](../estimating/quote-editor.md)) puts the die or plates here
when it is converted, the way [Board to order](board-to-order.md) proposes board. Each row shows
what is needed (**Tooling**), the **Item**, **Customer**, **Order** and **Quote**, what the
quote **Charged** for it, and when it was **Won**. Nothing is ordered until someone raises the PO.

Tabs: **To order**, **On order** (with the **PO**, whether it was sent and when it is due),
**Dismissed**, and **Repairs** (below).

## Repairs

**Repairs** lists each die or plate set flagged as needing repair that an open order or job
needs: what is wrong, who flagged it and when, the orders and jobs waiting (soonest due first),
and its **PO** once it is sent out for repair. Press **Create repair PO** to raise a tooling PO
to repair it (pick the supplier, optionally a price and when it is **Due back**), or
**Repaired** once it is fixed. See
[Flag a die or plate for repair](../production/die-or-plate-repairs.md).

## Raise a tooling PO

For one die or plate set, press **Create PO** on its row. For several one maker makes, tick
them (**Pick all** ticks every row) and press **Raise tooling PO**. Either way:

1. Check the **Supplier** (the die maker or plate supplier). It starts as the supplier on file:
   whoever made this item's last die (or plates), else whoever made the last die (or plates) on
   any item, shown as "Last bought from …". When there is none, or the ticked rows have
   different ones, pick it.
2. Type each line's **Price** if the supplier has quoted (optional; it is in the supplier's
   currency), and optionally a **Due** date. With `costs.view` the quote's **Charged** shows
   next to each price.
3. Press **Raise PO**. The PO opens, with one line per die or plate set, each for its item. The
   rows move to **On order**.
4. On each line (**Actions** → **Edit**) type the maker's **Number** for a new die or plate set
   once you have it, and the **Price** if you left it blank.
5. Attach the CADs and artwork under **Files** on the PO, then
   [print or send it](send-a-purchase-order.md). The printed PO lists the files that go with it.

**Create PO**, **Raise tooling PO** and **New tooling PO** show only to people who can raise
POs (`purchasing.edit`).

## A die or plate no quote proposed

Press **New tooling PO** at the top of the screen (it is there even when the list is empty). It
opens **New PO** with type **Tooling (steel dies and print plates)** already picked
([Raise a purchase order](raise-a-purchase-order.md)). Use it for a replacement or spare: pick
**Replacement or spare die** (or plates) and the tool from the register.

## Dismiss one

When an existing die will do, press **Dismiss** on the row and say **Why**. It moves to
**Dismissed**; **Restore** puts it back. One already on a PO cannot be dismissed: cancel its PO
line instead, and it comes back to **To order** by itself.

## Receive it

[Receive the PO](receive-goods.md) as any other. For each tooling line received:

- A **new** die or plate set goes in the register under the line's number, made by the
  supplier, in Good condition. If a tool already in use has that number, that one is renewed
  instead. A new one with no number yet is refused: add the number to the line first.
- A **replacement or spare** renews the tool it names: back to Good, the supplier as its maker,
  and the line's die type or colours. It also clears the tool's repair flag.
- A **repair** puts the tool it names back in Good condition, keeps its maker, and clears its
  repair flag.
- Its items are set to name the tool (their die or print reference), so the job sheet and the
  register find it.

The files on the PO stay with it: the die or plate's **Purchases** in the
[register](../production/dies-and-plates.md) shows them.

## Cost against charge

The tooling PO's **Cost vs charge** panel lists each line's cost (its value in CAD) next to the
charge billed to the customer for it (from the quote), and the difference: green when the
charge covers the cost, red when it does not. The register shows the same for each die or plate
set across every PO it was bought on.

## On the dashboard and jobs

- **Waiting on you** counts **Tooling to order**, **Tooling POs not sent** (open tooling POs
  not yet printed or sent) and **Tooling to repair** (dies and plates needing repair that orders
  need, with no repair PO yet) for purchasing ([Waiting on you](../general/waiting-on-you.md)).
- A job whose item waits on a new die or plates shows it: "Die to order", "Plates on order,
  due 01/09/27" or "Die late", on the job page, the jobs list and planning cards, with a link
  to the tooling PO.

## Coming from the old system

OrderlineBOX bought dies and plates on its sundry POs, by description, and kept the Forme and
Stereo lists by hand. RL One gives tooling its own PO type that fills the register when it
arrives and links the tool to its items. See docs/departures.md, "Dies and plates have their
own PO".

## Related

- [Dies and printing plates](../production/dies-and-plates.md)
- [A purchase order's page](purchase-order-page.md)
- [Send a purchase order](send-a-purchase-order.md)
- [Board to order](board-to-order.md)
