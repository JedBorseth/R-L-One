---
title: Create a manual invoice
summary: Invoice something no shipment bills, such as tooling or a one-off charge, from free-text lines, charge items or a customer's parts.
screens: ["/invoices"]
roles: [accounts, manager, admin]
---

# Create a manual invoice

For anything not invoiced by a shipment: a cutting die, a one-off charge, or goods sent another
way.

## Where

Delivery and invoicing → **Invoices** → **New manual invoice**. Needs `invoicing.edit`
(Order desk, Accounts, Manager, Admin).

## Steps

1. **Customer**: choose the account (ZZACME). Its tax code and currency apply. For an account
   on US dollars, prices are in US dollars: at the order's rate when you pick **Our order no.**,
   else at today's US$ selling divisor
   ([Orders in US dollars](../sales/orders-in-us-dollars.md)).
2. **Invoice date**, **Customer PO** (optional), **Our order no.** (optional; see
   [Invoice from an open order](#invoice-from-an-open-order)), **Carrier** and **Delivery note
   no.** (optional).
3. **Delivered to**: Account address or a delivery address. It shows once the customer has a
   delivery address; until then the invoice goes to the account address. Tax follows
   where the goods go
   ([Which tax code is used](../sales/delivery-addresses.md#which-tax-code-is-used)). **New address**, under it, adds a delivery
   address to the customer without leaving the invoice, and picks it. The button needs
   `sales.edit`, which Accounts, Order desk, Manager and Admin all hold. The address can also
   be added on the customer's [Delivery addresses](../sales/delivery-addresses.md) tab first.
4. **Invoice only** is ticked. Untick it only when the goods ship with this invoice: each
   part's quantity then comes off its free pallets, oldest first.
5. **Lines** (**Add line** for more): in **Part or charge**, pick a charge item (an admin fee,
   a tariff charge) or a part to fill the line, or pick nothing and type a **Description**
   ("Cutting die"). Enter **Quantity**, **Price**, **Per**, **Tax** and, for a part, **Cost**
   (asked for when the part has none). **Tax** starts at the
   customer's (or delivery address's) code, shown with its name, such as "G · GST 5%".
   **Cost** is what the line cost RL, for the margin; it is not printed on the invoice.
   **Account** under the description is the income account
   the line is charged to: the charge item's, else the default. A part or an order line says **As
   set for this item**: the account Setup gives its style. **Slip no.** (optional) is the
   packing slip or release number that line's goods went on. It prints on the line as "Your
   delivery ref". Left empty on an order's line, the order line's own delivery reference prints.
6. **Notes**: printed on the invoice.
   A **Tax warning** under the lines means the customer's code looks wrong for where the goods go:
   pick the right one on each line. The grey line above the totals says why each tax is charged: the
   customer's code, the delivery address's own, or its province's in place of the customer's. A PST
   that only the province's code adds is a warning: check that it is due.
7. Check Goods, Tax and Total (in the order's currency when you picked **Our order no.**;
   prices are kept to 3 decimals). An order with a [deposit](deposits.md) shows it as **Less deposit** and click **Create invoice**. It waits as **To issue**.

## Invoice from an open order

For a deposit, use [**New deposit** on the order](deposits.md): it is taken off the order's invoices
for you. To bill the order's goods or tooling before they ship:

1. After the customer, open **Our order no.**. It lists the customer's open orders with
   something left to invoice: number, date, PO and, if you see prices, the value left. Type to
   search by number or PO: Enter takes the best match. An order number that isn't listed can still
   go on the invoice: pick **Use order … without filling the lines**, the last row.
2. Pick the order. The **Customer PO** and **Delivered to** fill from it, and a line is added
   for each order line with something left to invoice (its part, price, per and cost; the
   quantity is what is left) and for each one-off charge not invoiced yet. Each says where it
   came from ("Order line 1234/1 · 400 left to invoice").
3. Remove lines you don't want to bill, lower quantities, change prices, or add lines by hand. A
   price below the order's is pointed out: the goods billed here are not billed again when they
   ship, so the difference would never be charged.
4. Keep **Invoice only** ticked: the goods ship later on a BOL.

What this invoice bills **counts as invoiced on the order**:

- The order page shows how many in the line's **Invoiced ahead** column.
- When the goods ship, the BOL's invoice bills only what was not invoiced ahead. If everything
  on the BOL was invoiced ahead, the BOL has no invoice. Shipping more than was invoiced ahead
  bills the extra.
- If the line is then closed or cancelled with some of them never shipped, the customer has paid
  for goods they won't get. It shows under **Billed, not shipped** until you
  [credit it](invoices.md#billed-not-shipped).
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
- A charge item fills the description, its usual price ("Usual price" under the price), per,
  tax and account; change any of them on the line. Accounting keeps the charge items and
  accounts on Setup ([income accounts and charge items](income-accounts-and-charge-items.md)).
- The picker opens wide: charge items first, then **This customer's parts**, then **Stock
  items**. Search by part no., charge code or description.
- A free-text line's cost is 0 unless typed.
- A tax code that reads "no rate set" has no rate yet, and the dialog warns about it. The invoice
  can be created but not issued until accounting sets the code's rate on Setup → Codes; pick
  another tax code to issue it now.
- Customers that came from the old system on its numeric tax codes were moved to the letter
  codes: 1 to G (GST 5%), 4 to Z (zero-rated export) and 5 to GE (GST exempt). Code 3 is left
  for accounting to decide.
- Unticking **Invoice only** ships goods, so an account **on stop** needs a **One shipment**
  [credit override](credit-overrides.md), used up by the invoice, as a BOL does. Invoice only
  needs none.
- **Per** offers each, per 100, per 1,000 and for the lot, each unit once. For an item it also
  offers per sq ft, per MSF (1,000 sq ft), per sq m, per lb, per kg, per ton and per pallet, when the item has the blank size, board weight or
  quantity per pallet that needs. The invoice then keeps the price per 1,000 pieces it comes to,
  shown under **Per**: $50 per 1000 ft² of a 32 ft² sheet is $1,600.00 per 1,000. A unit that is
  not offered is missing that figure on the item: add it there, or price the line each. Case, roll,
  litre and metre are never offered: nothing says how many pieces one is.
- Prices are kept to 3 decimals; goods are worked out from the price as printed.
- Tax is worked out on the invoice's total, for each tax (GST, then PST), as QuickBooks does, not line
  by line.
- To bill another customer what a credit note took off the wrong one, use
  [**Bill another customer**](raise-a-credit-note.md#the-wrong-customer-was-billed) on the credit note.
- Until issued it can be [edited](correct-a-pending-invoice.md) or [voided](void-an-invoice.md).

## Coming from the old system

Replaces Create Manual Invoice (`PCKt007`), which needed a part or spec on every line.

## Related

- [Issue and post invoices](issue-and-post-invoices.md)
- [Income accounts and charge items](income-accounts-and-charge-items.md)
