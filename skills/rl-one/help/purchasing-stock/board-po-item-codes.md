---
title: Item codes on board POs
summary: Board ordered for a customer's item goes to the supplier as the PO number with a disguised item code after it (70158-Z1014A), so the load tag says which item it is for without naming the customer.
screens: ["/purchasing/$poNo", "/purchasing/$poNo/print", "/purchasing/board-orders", "/goods-in/by-supplier", "/expected-deliveries", "/expected-deliveries/forklift", "/stock/board-trace"]
roles: [purchasing, production, manager, admin, shopfloor]
---

# Item codes on board POs

When you order board for a customer's order, the supplier's copy of the PO gives a PO number
with a short **item code** after it, for the supplier to put on the load tag:

| Item | PO | The supplier sees |
| --- | --- | --- |
| ZZA1014 | 70158 | **70158-Z1014A** |
| ZZX1000 | 70158 | **70158-Z1000X** |
| ZZQX1006 | 70158 | **70158-Z1006X** |

The code is the first letter of the item's letters, the item's number, then the last of its
letters. When the board comes in, whoever unloads it can tell which item it is for, but the
supplier can't easily tell whose item it is. Nobody types the code: RL One works it out.

## Where it shows

- **The printed PO** (Print on the PO page, or Print board orders): each board line for a
  customer's item prints **PO no. for load tag: 70158-Z1014A**. When every line has the same
  code, the PO number at the top and the "Please quote PO …" line carry it too.
- **The PO page**: **Supplier's PO** on each line, for example 70158-Z1014A.
- **Receive goods** and **Receive by supplier**: each line shows the PO number as the load tag
  gives it.
- **Expected deliveries**: the **Supplier's PO** column. The **forklift screen**: under the PO
  number.

## Which lines get a code

- Board sheets for a job, or for a sales order line. Each line gets its own item's code, so a
  PO for several items has a different code on each line.
- Board on a PO raised against a sales order, when every line of that order is for the same
  item, even if the PO line itself names no job (many POs brought over from the old system).
- **Stock sheets get none**: they aren't for one customer's order, so they print the plain
  PO number. So do rolls and every other kind of PO.
- An older item number keeps its digits and any letter after them: ZZA237 gives Z237A, ZZA342B
  gives Z342BA.

## When a line has no item

If a board PO is for a customer order but a line has no item to take a code from, the PO page
says **Line 2 has no item, so the supplier gets the plain PO number for it**. To fix it:

1. If the PO is printed or sent, **Unlock** it first.
2. Choose **Line actions → Edit** on the line.
3. Type the job the sheets are for in **Job**, and **Save**.
4. Print or send the PO again.

Leave **Job** blank for stock sheets.

## The code is kept as sent

When the PO is printed in a batch or marked as sent, each line keeps the code it went with. If
the item is renumbered afterwards (a customer's prefix changes), the PO still shows the code
on the supplier's load tag. Giving a line another job clears it, and the line takes that
job's item's code when it is next printed or sent. POs printed before codes were added show
none.

## Searching

The PO number is still the plain number in RL One. Type either the number or the full code
from a load tag (70158 or 70158-Z1014A) in the search box (⌘K), the purchase order list's
search, or [Trace a board PO](trace-a-board-po.md): both find the same PO. The same goes for
the PO typed when booking rack trim or moving board to trim.

## What the supplier's copy leaves out

The printed PO names the job and our order number (RL's own numbers), never the customer's
name, the customer's PO or the item number. The one exception is board shipped straight to a
customer: the delivery address names them.

## Good to know

- Two items can give the same code (two customers whose letters start and end alike). The PO
  number is what ties the board to the order; the code is a quick check on the floor.

## Related

- [Print board orders](print-board-orders.md)
- [Purchase order page](purchase-order-page.md)
- [Receive goods](receive-goods.md)
- [Trace a board PO](trace-a-board-po.md)
