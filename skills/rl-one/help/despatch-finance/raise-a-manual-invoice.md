---
title: Raise a manual invoice
summary: Invoice something no despatch bills, such as tooling or a one-off charge, from free-text lines or a customer's parts.
screens: ["/invoices"]
roles: [accounts, manager, admin]
---

# Raise a manual invoice

For anything not invoiced by a despatch: a cutting die, a one-off charge, or goods sent another
way.

## Where

Despatch and invoicing → **Invoices** → **New manual invoice**. Needs `invoicing.edit`
(Accounts, Manager, Admin).

## Steps

1. **Customer**: choose the account (ZZACME). Its tax code and currency apply.
2. **Invoice date**, **Customer PO** (optional), **Our order no.** (optional; see
   [Invoice from an open order](#invoice-from-an-open-order)), **Haulier** and **Delivery note
   no.** (optional).
3. **Delivered to**: Account address or a delivery address. Tax follows the delivery address
   when it has its own tax code.
4. **Invoice only** is ticked. Untick it only when the goods ship with this invoice: each
   part's quantity then comes off its free pallets, oldest first.
5. **Lines** (**Add line** for more): pick a **Part** to start from its price, or leave "No
   part" and type a **Description** ("Cutting die"). Enter **Quantity**, **Price**, **Per**,
   **Tax** and, for a part, **Cost** (asked for when the part has none).
6. **Notes**: printed on the invoice.
7. Check Goods, Tax and Total and click **Raise invoice**. It waits as **To issue**.

## Invoice from an open order

To bill an order before it ships (a deposit, tooling, goods invoiced ahead of delivery):

1. After the customer, open **Our order no.**. It lists the customer's open orders with
   something left to invoice: number, date, PO and, if you see prices, the value left. Type to
   search by number or PO.
2. Pick the order. The **Customer PO** and **Delivered to** fill from it, and a line is added
   for each order line with something left to invoice (its part, price, per and cost; the
   quantity is what is left) and for each one-off charge not invoiced yet. Each says where it
   came from ("Order line 1234/1 · 400 left to invoice").
3. Remove lines you don't want to bill, lower quantities, change prices, or add lines by hand.
4. Keep **Invoice only** ticked: the goods ship later on a BOL.

What this invoice bills **counts as invoiced on the order**:

- The order page shows "*n* invoiced ahead" under the line's despatched quantity.
- When the goods ship, the BOL's invoice bills only what was not invoiced ahead. If everything
  on the BOL was invoiced ahead, the BOL has no invoice. Shipping more than was invoiced ahead
  bills the extra.
- A charge billed here is marked invoiced on the order, and no BOL bills it again.
- You can't invoice more of an order line than it has left (ordered, less shipped, less
  already invoiced ahead).
- To undo it, [void](void-an-invoice.md) it while it is **To issue**: the quantity and charges
  go back to the order. That is refused once a BOL has shipped some of what it billed (cancel
  that BOL first, or issue the invoice and credit what didn't ship).
- A [credit note](raise-a-credit-note.md) on it gives back what hasn't shipped yet, and the BOL
  bills it when it ships. It doesn't take goods back into stock (none went with this invoice).
  Once issued, its quantity can't be amended.

Typing an order number that isn't listed (an old or closed order) keeps it as a reference only,
with no lines filled.

## Good to know

- A part's price comes from the item's quote for exactly that quantity, else the customer's
  price list, as it stood on the invoice date; you can still change it.
- Only the customer's own parts, the stock items (RL's own generic boxes, the
  [house account](../sales/edit-a-customer.md#the-house-account)'s), and parts belonging to no
  customer can be picked. The house account itself can't be invoiced.
- A free-text line's cost is 0 unless typed.
- Unticking **Invoice only** ships goods, so an account **on stop** needs a **One despatch**
  [credit override](credit-overrides.md), used up by the invoice, as a BOL does. Invoice only
  needs none.
- Prices are kept to 4 decimals; goods are worked out from the price as printed.
- Until issued it can be [edited](correct-a-pending-invoice.md) or [voided](void-an-invoice.md).

## Coming from OrderlineBOX

Replaces Create Manual Invoice (`PCKt007`), which needed a part or spec on every line.

## Related

- [Issue and post invoices](issue-and-post-invoices.md)
