---
title: To order (everything to buy, and POs not sent)
summary: One page for everything to order, a tab each for board, stock sheets, rolls, ink, tooling and empty pallets with how many wait on it, and one list of every PO raised but not yet printed or sent.
screens: ["/to-order", "/to-order/not-sent", "/to-order/empty-pallets"]
roles: [purchasing, manager, admin, estimating, accounts, production, sales, readonly, shopfloor]
---

# To order

Everything RL buys has one place to start: **To order**. Each tab is the screen that already did
the job, so raising a PO works exactly as it did there. The last tab lists every PO that has
been raised and not yet sent to the supplier.

## Where

Purchasing → **To order**, at the top of the section. It opens on the first tab you may open.
Needs `stock.view`.

## The tabs

| Tab | The screen | Its count | Who sees the tab |
| --- | --- | --- | --- |
| **Board** | [Board to order](board-to-order.md): board for jobs, kit parts, bought-in lines | Jobs needing board | `costs.view` |
| **Stock sheets** | [Board inventory](reorder-stock-sheets.md) with **Due a re-order only** ticked | Sheet sizes short for jobs, below min or at re-order level | `stock.view` |
| **Rolls** | [Roll stock to order](roll-stock-to-order.md) | Widths below min or short for jobs | `stock.view` |
| **Ink** | [Ink to order](ink-to-order.md) | Inks short for jobs or below min (each once) | `stock.view` |
| **Tooling** | [Tooling to order](tooling-to-order.md) | New dies and plates to order, plus tools to repair | `purchasing.view` |
| **Empty pallets** | [Pallets to order](empty-pallets.md#pallets-to-order), the section under the Empty pallets list | Stocked pallet sizes with a suggested order | `stock.view` |
| **POs not sent** | The list below | POs not sent | `purchasing.view` |

- Each count is worked out as the dashboard's **Waiting on you** tile for the same screen, so
  the two agree. The count is amber while something waits, grey at 0.
- You see only the tabs whose screens you could already open. With one tab or none, the row
  of tabs is not shown.
- Each tab keeps its own address (`/board-to-order`, `/stock/rolls-to-order` and so on), so
  bookmarks, pinned screens and dashboard tiles open the right tab. The sidebar lists only
  **To order**; search (⌘K) still finds **Board to order**, **Ink to order** and the rest by
  name. A screen you had pinned stays pinned.
- **Empty pallets** opens Pallets to order on its own (`/to-order/empty-pallets`); raising a
  pallet PO works as under the list. The [Empty pallets](empty-pallets.md) list itself (sizes,
  counts, reused, take off) stays under Inventory, without the tabs.
- **Stock sheets** is Board inventory with **Due a re-order only** ticked. Untick it and you
  are on the full Board inventory, without the tabs.

## POs not sent

Every open PO raised and not yet printed or marked as sent, whatever it buys, oldest first.

- Columns: **PO**, **Buys**, **Supplier**, **Raised** (the order date), **Raised by**,
  **Earliest due** (of its open lines), **Lines**. On a narrow screen **Raised by** and
  **Lines** are left out first.
- **What it buys**: **All**, or one of **Board** (board for jobs), **Stock sheets**,
  **Rolls**, **Ink**, **Tooling**, **Sundry** and **Bought-in** (stocked-product and
  back-to-back POs), each with its count. Only the kinds on the list show.
- **Search** by PO number, supplier code or supplier name.
- **Print** on a row opens that PO to print; **Print all** opens the POs shown (up to 100) in
  one print run, or only the ticked ones when you tick some. On the print page, **Mark printed** locks them and takes them off this list.
- **Mark as sent** records how the PO went to the supplier, as on the
  [PO's page](send-a-purchase-order.md); it locks the PO and takes it off this list. Needs
  `purchasing.edit`. To mark several that went the same way, tick them and press **Mark N as
  sent**.
- **Print board orders** (top right) opens [Print board orders](print-board-orders.md), with
  its **Stock board** and **Job orders** tabs and **Print all**, unchanged.
- POs brought over from OrderlineBOX are left out: the old system sent them.

## Related

- [Board to order](board-to-order.md), [Board inventory and re-ordering stock sheets](reorder-stock-sheets.md),
  [Roll stock to order](roll-stock-to-order.md), [Ink to order](ink-to-order.md),
  [Tooling to order](tooling-to-order.md), [Empty pallets](empty-pallets.md)
- [Send a purchase order](send-a-purchase-order.md), [Print board orders](print-board-orders.md)
