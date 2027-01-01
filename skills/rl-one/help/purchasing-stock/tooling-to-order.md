---
title: Order dies and plates (Tooling to order and tooling POs)
summary: Create a tooling PO from a row (or several ticked rows) for the new dies and print plates won quotes need, with the supplier on file; attach the CAD or artwork while ordering, mark its revision and approve it; send the PO with the current, approved revision; check the die or plates against it when they arrive; and compare cost with the customer's charge.
screens: ["/tooling/to-order"]
roles: [purchasing, manager, admin, estimating, accounts, readonly]
---

# Order dies and plates (Tooling to order and tooling POs)

Steel dies and print plates are bought on a **tooling PO**, a purchase order of their own. A
line buys one die or plate set: a new one, or a replacement or spare of one in the register.
When it arrives, receiving the line puts the tool in the register and on its items.

## Where

Purchasing → **To order** → **Tooling** (a tab of [To order](to-order.md)). Needs `purchasing.view` to look; raising a PO and dismissing
need `purchasing.edit` (Order desk, Purchasing, Manager, Admin). Costs and charges need
`costs.view`.

## Where the list comes from

A quote ticked **New die needed** or **New print plate needed** (with the plate colours) in its
Tooling section ([The quote editor](../estimating/quote-editor.md)) puts the die or plates here
when it is converted, the way [Board to order](board-to-order.md) proposes board. Each row shows
what is needed (**Tooling**, with a new die's number when it has one already), the **Item**, **Customer**, **Order** and **Quote**, when it was
**Won**, and what the quote **Charged** for it. Nothing is ordered until someone raises the PO.

Tabs: **To order**, **On order** (with the **PO**, when it was **Sent** and when it is **Due**),
**Dismissed** (when, by whom and why), and **Repairs** (below).

## Files before ordering

Each row has **Files**: it opens the item's Files panel (and the quote's, when the die came from
a quote). Add the CAD (die) or artwork (plates) there before the PO exists: a DXF, DWG,
ArtiosCAD (ARD) or CFF2 file is marked as a CAD by itself; for a PDF or picture press the pencil
and set **What it is** to CAD or Artwork. Give its **Revision** and press **Approve** once it is
the one to make the tool from. See [CAD and artwork revisions](#cad-and-artwork-revisions).
Adding files to an item needs `estimating.edit`.

## Repairs

**Repairs** lists each die or plate set flagged as needing repair that an open order or job
needs: what is wrong, who flagged it and when, the order and job that need it soonest (**+2 more**
lists every one waiting), and its **PO** once it is sent out for repair, with when it is **Due
back**. Press **Create repair PO** to raise a tooling PO
to repair it (pick the supplier, optionally a price and when it is **Due back**), or
**Repaired** once it is fixed. See
[Flag a die or plate for repair](../production/die-or-plate-repairs.md).

## Raise a tooling PO

For one die or plate set, press **Create PO** on its row. For several one maker makes, tick
them (**Pick all** ticks every row) and press **Raise tooling PO**. Each die shows its number, when
its quote or item gives one. Either way:

1. Check the **Supplier** (the die maker or plate supplier). It starts as the supplier on file:
   whoever made this item's last die (or plates), else whoever made the last die (or plates) on
   any item, shown as "Last bought from …". When there is none, or the ticked rows have
   different ones, pick it.
2. Type each line's **Price** if the supplier has quoted (optional; it is in the supplier's
   currency), and optionally a **Due** date. With `costs.view` the quote's **Charged** shows
   next to each price.
3. Under **Files for the maker**, each line lists the files on its item and quote. The current,
   approved CAD (or artwork) is ticked; an old revision is crossed out and not ticked. Tick or
   untick what goes. **Attach files** adds new ones from your computer: say whether each is the
   CAD (or artwork) or another file, its revision, and whether it is **Approved** (you are
   recorded as approving it). A line with no approved CAD or artwork says so: the PO will warn
   until it has one.
4. Press **Raise PO**. The PO opens, with one line per die or plate set, each for its item, and
   the files on it for their line, without uploading them again. The rows move to **On order**.
5. On each line (**Actions** → **Edit**) check what the maker needs: dies have **Number up**,
   **Die size**, **Press sheet** and **Board grade and flute**, filled in from the item where it
   has them; plates have **Print size**. A new die's **Number** starts as the one its quote or item
   gives; plates have none until you type it. Type the maker's **Number** for one without
   once you have it (or leave it for the receiver), and the **Price** if you left it blank.
6. [Print or send it](send-a-purchase-order.md). The printed PO shows each line's number up,
   sizes, board and the CAD revision it is made to, and lists the files that go with it.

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

## CAD and artwork revisions

A die is made from its CAD, plates from their artwork. On an item, a quote, a tooling PO, a job
or a die or plate, a file can be marked as the **CAD** or the **Artwork** with its **Revision**
(pencil → **What it is**, **Revision**). Each shows a badge:

- **Current, approved by … on MM/DD/YY** (green): the latest approved one. It is the one that
  goes to the maker, and the one the shop floor opens.
- **Old revision: don't use** (grey, crossed out): approved before the current one, or added
  before it was approved. Kept for the record; it does not go to the maker.
- **Not approved** (amber): waiting. Press **Approve** on it (or tick **Approved** in the
  pencil) once it is right; the one before it becomes old.

On a PO with more than one line, the pencil's **Goes with** says which line a file is for; a file
for the whole PO goes with every line. Changing these needs the same permission as changing the
record's files.

## The PO's files

On the tooling PO's page, **Files for the maker** holds the files that go with it, with their
badges and the line each is for. Each line shows its approved CAD ("CAD rev B approved
12/28/26"), or **No approved CAD** in amber. **On the items** lists the CADs and artwork on the
lines' items with **Add to PO**: it puts the file on the PO for that line, keeping its revision
and approval, without uploading it again.

## Send it

**Email supplier** emails the PO with the files ticked, which for a tooling PO is all of them but old
revisions ([Print or send a purchase order](send-a-purchase-order.md)). Or send it yourself:
**Mark as sent** on a tooling PO lists the files that go with it (old revisions left out), each
a link to download and attach to your email, and warns for each die or plate line with no
approved CAD or artwork; the email warns the same way. Once sent, the PO's **Sent to the supplier** shows which files and
revisions went ("With ZZ die.dxf (CAD rev B, line 1)").

## Receive it

[Receive the PO](receive-goods.md) as any other. Each die or plate line asks for:

| Field | |
| --- | --- |
| **Die number** (or plate number) | Required for a new tool. Starts as the line's number; type the number marked on it if the line has none |
| **Shelf location** | Required, where it is kept. A replacement starts with the old tool's shelf. Not asked for a repair: its shelf is known |
| **Matches the CAD?** (or artwork) | Required: **Yes** or **No** |
| **Note** / **Add photo** | Optional: what doesn't match, a photo of it |
| **Condition** | Starts at Good |

**Book receipt** refuses a die line without its number, shelf or the check. Then, for each line:

- A **new** die or plate set goes in the register under its number, made by the supplier, on its
  shelf, in the condition given, with the line's number up and die (or print) size. If a tool
  already in use has that number, that one is renewed instead.
- A **replacement or spare** renews the tool it names: the condition given, the supplier as its
  maker, the new shelf, number up and size, and the line's die type or colours. It also clears
  the tool's repair flag. Its old CAD stays on it, marked old once the new one is current.
- A **repair** puts the tool it names back in the condition given, keeps its maker and shelf, and
  clears its repair flag.
- One that **doesn't match** is still received, but flagged **Needs repair** with what's wrong,
  so every order and job that needs it warns until it is sorted
  ([Flag a die or plate for repair](../production/die-or-plate-repairs.md)).
- The line's files (those for the line and those for the whole PO, photos included) are put on
  the die or plate, so its Files panel, its items' Documents tab and the shop floor show the CAD.
- Its items are set to name the tool (their die or print reference), so the job sheet and the
  register find it.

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
arrives and links the tool to its items. It kept no CAD revisions and no check at receiving. See
docs/departures.md, "Dies and plates have their own PO" and "CAD revisions follow the tool".

## Related

- [Dies and printing plates](../production/dies-and-plates.md)
- [A purchase order's page](purchase-order-page.md)
- [Send a purchase order](send-a-purchase-order.md)
- [Board to order](board-to-order.md)
