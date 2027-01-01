---
title: Complaints
summary: Record what a customer complained about, link the return, redo and credit note that answered it, and close it.
screens: ["/complaints", "/complaints/$complaintNo", "/orders/$orderNo", "/despatches/$despatchNo", "/returns/$returnNo", "/customers/$code"]
roles: [sales, manager, admin, purchasing, accounts, production, estimating, readonly, shopfloor]
---

# Complaints

One record of what a customer was unhappy with and everything done about it: the goods they sent
back, the order or job that makes them again, and the credit note.

## Where

Sales → **Complaints**. Needs `orders.view` to read and `orders.edit` (Sales / CSR, Order desk,
Manager, Admin) to raise, change, link or close.

A complaint also shows on the order it is about (and on its redo order), its BOL, its return, and
the customer's **Complaints** tab.

## Raise one

1. Click **Raise complaint** on the BOL, the return, the order's **Complaints** panel or the
   customer's **Complaints** tab, or on the Complaints list for any customer. From a record, the
   customer and its number are filled in, and a return is linked. From a
   [delivery with a problem](../despatch-finance/deliveries-with-a-problem.md), the notes start with
   what went wrong.
2. Pick the **Reason**.
3. Check **Raised on**, and the **Order or their PO** and **BOL** it is about. Both are optional. The
   order is found by the customer's PO number or ours; with no customer picked yet, picking the
   order fills the customer in.
4. Type what the customer said in **Notes**.
5. Click **Raise complaint**. Its page opens.

Add photos on its **Documents** tab, and talk about it under **Comments**.

## Link what was done

On the complaint, under **Done about it**:

- **Record return** records the goods sent back, on the complaint's BOL, or on one of its order's
  that you pick, and links the return. Needs `despatch.edit`.
- **Enter redo order** starts an order with the lines of the order complained about. Check the
  quantities and the prices (0 when the customer isn't paying for it) and enter it: it is linked as
  the redo.
- A return already recorded on the same BOL shows with a **Link return** button.

For anything else, click **Link**, pick **Return**, **Redo order**,
**Redo job** or **Credit note**, and type its number. A linked return's credit note shows by
itself. **Unlink** takes one off.

With `costs.view`, **Redo material** shows what the material issued to the redo job, the redo
order's jobs or the return's replacement jobs has cost. Every redo is on
[Redo cost](../production/report-redo-cost.md), by week.

Linking only points at the record. See [record a return](../despatch-finance/record-a-customer-return.md),
[enter an order](enter-a-sales-order.md) and
[raise a credit note](../despatch-finance/raise-a-credit-note.md).

## Close it

Click **Close complaint** and say what was done about it. It stays listed and can be opened again
with **Open again**. The list shows open complaints until **Status** says otherwise.

## Good to know

- A record of another customer can't be linked, nor a cancelled return or a void credit note.
- The order complained about can't be linked as its own redo.
- The reasons are kept on Setup → Code tables → **Complaint reasons**.
- The next time the item is ordered, [order entry](enter-a-sales-order.md) shows the complaint
  under the line.
- Who changed what is on the **History** tab.
- If someone else changes the complaint while you have it open, a note shows their value beside yours for a
  box you both changed: keep what you typed or take theirs. Anything else they changed comes in by itself.

## Coming from the old system

The old system has no complaint record.

## Related

- [Customer returns](../despatch-finance/customer-returns.md)
- [Which correction?](../despatch-finance/which-correction.md)
