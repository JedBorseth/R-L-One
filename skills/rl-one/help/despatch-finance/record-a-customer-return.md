---
title: Record a customer return
summary: Take goods back against the BOL they went out on, restock or scrap each line, and reopen the order if they ship again.
screens: ["/despatches/$despatchNo", "/returns/$returnNo/print"]
roles: [purchasing, manager, admin]
---

# Record a customer return

When a customer sends goods back, record it on the BOL they went out on so the stock, the
order and the invoice all know.

## Where

The BOL's page → **Record return**. Or **Record return** on
[Customer returns](customer-returns.md) or on a [complaint](../sales/complaints.md): pick the BOL by
its number, the order number or the customer's PO, unless the complaint already says which. Needs
`despatch.edit`.

## Steps

1. Click **Record return** in one of those places.
2. The dialog lists each line's item, order / line and
   description, with **Shipped** and **Left to return**.
3. On each line that came back, enter **Returned** and choose **Goods**: **Back to stock** or
   **Scrapped**.
4. Pick the **Reason**, the **Returned on** date and, for restocked goods, **Restock to** (a
   location; Warehouse by default).
5. Add **Notes** ("Crushed on the truck, 2 pallets").
6. Tick **Ship them again** if the customer still wants the goods: the order lines reopen for
   what came back so it can be shipped again. The new BOL bills them again, so the customer is
   credited for these either way. Leave it unticked if the customer is just credited.
   - When goods were **Scrapped**, they have to be made again: **Raise a job to make the scrapped
     goods again** is ticked. Enter **Job due**. Untick it to raise the job later. It needs
     `orders.edit`; without it, someone in Sales raises it from the return's page.
7. Click **Record return**. RL One says "Return … recorded".
8. Open the return and **Print returns note** for the warehouse; it prints labels for the
   restocked pallets.

## What happens

- Back to stock: a new pallet per line, free of any job, at what the shipped pallets cost.
- Scrapped: no stock; recorded as a loss at that cost (Scrapped value).
- Made again: a job for the scrapped quantity, on the same order line, so it ships there.
  Production is told ("Replacing returned goods: …"). The job makes no more than the order still
  needs, which can be fewer than were scrapped. The return's lines show it and how many it makes under
  **Made again by**, or **No job yet** in amber until there is one.
- The BOL can no longer be cancelled, unless the return is.
- Nothing is credited yet. Accounts gets a notification, and the return waits under **Returns to
  credit** until they [credit it](credit-a-return.md) or say it needs none. The BOL's delivery problem,
  if it has one, stays open until then.

## Recorded by mistake

Open the return and click **Cancel return**, with a **Reason**. The restocked goods come out of
stock again, order lines it reopened count as shipped again, and the BOL is as it was before. The
return stays listed, marked cancelled, with who, when and why. Then record it again correctly.

It is refused when:

- a credit note credits it: void the credit note first. Once that is posted, the return stands.
- a job is making its goods again: cancel the job first.
- goods it restocked have been used, shipped or adjusted since.
- an order line it reopened has shipped again.

## Raise the job later

Open the return and click **Make them again**, enter **Job due** and click **Raise job**. The button
shows while scrapped goods still have to ship again and no job makes them. A kit or an item bought in
has no such job: its order line is open again, so buy it or raise what it needs from the order.

## Good to know

- You can't return more than shipped less what already came back, on another return or on a credit note
  that said its goods came back. **Left to return** counts both.
- **Returned on** is from the ship date to today.
- Use this rather than a credit note's "Back in stock" answer for anything that went on a
  BOL: it can scrap goods and reopen the order line, which the credit note can't.

## Related

- [Customer returns](customer-returns.md)
