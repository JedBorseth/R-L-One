---
title: Raise a purchase order
summary: Raise a PO for sundries, bought-in stocked products, stocked tape and wrap or stock board sheets, then add its lines.
screens: ["/purchasing", "/purchasing/$poNo"]
roles: [purchasing, manager, admin]
---

# Raise a purchase order

Use **New PO** for things bought by hand: sundries (non-stocked items), stocked products
(bought-in items received to stock), board stock sheets and tooling (steel dies and print
plates). Board a job is short of comes from
[Board to order](board-to-order.md) ([extra sheets for a remake](#extra-sheets-for-a-remake) are
ordered here), back-to-back orders from the
[back-to-back dialog](back-to-back-order.md), and rolls from [New roll PO](order-chipboard-rolls.md).

## Where

Purchasing → Purchase orders → **New PO**. Needs `purchasing.edit` (Order desk, Purchasing, Manager,
Admin).

## Steps

1. Click **New PO**.
2. **Type**: **Sundries (non-stocked items)**, **Stocked products (bought-in
   items, tape, wrap)**,   **Board (stock sheets)** or **Tooling (steel dies and print plates)**. The **Category**
   follows (Sundries, Bought-in, Raw material; Sundries for tooling); change it if needed.
   **New tooling PO** on [Tooling to order](tooling-to-order.md) opens this with Tooling
   already picked.
3. **Supplier**, then **Order address** (the supplier's own address, or one of its order
   addresses). **Order date** starts on today: change it when the order was placed on another
   day. It can't be changed once the PO is raised.
4. For a supplier in another currency: optionally an **Exchange rate** (CAD per the supplier's
   currency, like 1.36). Every price on the PO then shows in CAD beside it, and a price has two
   linked boxes: type in either one ([both currencies](../sales/orders-in-us-dollars.md#us-and-canadian-dollars-side-by-side)). For a US$ supplier it starts
   filled in with the Bank of Canada's latest daily rate, with "Bank of Canada, *date*" under
   it; change it or clear it if you bought at another rate. Other currencies start blank (the
   bank rate RL One fetches is US dollars only). Goods are never received on a foreign PO
   with no rate: see [Receive goods](receive-goods.md).
5. On a sundry PO, optionally the **Sales order** it is bought for (the order's number).
6. **Notes** (printed on the supplier's copy): type them, or click **Add standard note** to add one of the notes kept on
   Setup → [Code tables](../general/code-tables.md) → Standard PO notes, after anything
   already typed. The button shows only when there is a standard note with text; Admin and
   Manager add the notes. Then **Raise PO**. The PO's page opens: add its lines next.
7. Click **Add line** and fill in the form:
   - **Sundry**: **Description**, quantity, **Unit**, price, **Discount %**, **Due**, and
     optionally **Department**, **Cost centre** and **Nominal** (blank nominal takes the
     supplier's default). **Job**: the job it is bought for, if any; what is received adds to
     that job's cost.
     The quantity is in the unit picked: 5 and **TNE** at $900 is 5 tonnes, $4,500. For a price per
     100 or 1,000 (HUN, THO) or for the lot, type the pieces: 5,000 at $20 per THO is $100.
   - **Stocked product**: search the **Product** by part number or description, then
     quantity, unit, price, due, **Pack size** and **Supplier ref**. Blank fields take
     the supplier's price on file. The list has items bought in to receive to stock, and stock
     parts of the kind **Other** (tape, wrap and the like): receiving them adds to their stock.
   - **Board**: search the **Board** by size, part number or grade (stock sheets first). When one is
     left, Enter takes it; the **Product** search does the same. Each sheet shows
     how many are in stock, on order and needed by open jobs, and how many that is short. Then
     **Sheets** (or type the **MSF**: the sheets follow, rounded up to whole sheets), **Price /
     MSF** and due. For a stock sheet the form shows what
     Board inventory's Re-order panel does: its MSF, price tier and the PO's total MSF, the size's
     stock, usage and weeks of cover, **Use suggested** / **Order to next break** / **Use
     re-order level**, and a warning under the supplier's minimum or past the size's maximum
     weeks of cover (see [Re-order stock sheets](reorder-stock-sheets.md)). The PO's other
     board lines count to its total. A blank price takes the price the review shows: the
     supplier's band price, or its linked price book's when it has none, and the price for the
     PO's total when the supplier's breaks count the whole order. A price on file in another
     currency than the PO's is converted at the PO's exchange rate.
   - **Tooling**: **What it buys** (**New cutting die**, **New print plates**, **Replacement or spare
     die**, **Replacement or spare plates**, **Repair of a die**, **Repair of plates**). A new one
     takes its **Number** (it can wait until the maker gives it, but must be in before the line
     is received); a replacement or repair picks the die or plates from the register. Receiving
     a repair puts the tool back in Good condition and clears its
     [repair flag](../production/die-or-plate-repairs.md). Dies take a **Die type**, plates their
     **Colours**. **For items**: the item numbers it is for. Then quantity, price, discount,
     due and the expense coding, as a sundry. See
     [Tooling to order and tooling POs](tooling-to-order.md).
8. Click **Add line**. Repeat for each line. A quantity or price far above what was bought before, or a
   line over $250,000, asks **Is that right?** first ([what it asks about](../sales/enter-a-sales-order.md#is-that-right)).

## Extra sheets for a remake

A job that has its board already is not on Board to order, so order more for it here:

1. **New PO**, type **Board (stock sheets)**, the supplier, then **Raise PO**.
2. **Add line**: pick the board, type the **Sheets**, and put the job's number in **Job**.
3. Press **Add line**. The sheets are for that job when they come in.

## Good to know

- A stocked product must be a bought-in item that is received to stock, or it is refused
  ("not a purchased product"). The search only finds such items.
- Ordering an older version of an item asks first: "… is not the latest version … Order the
  latest instead?". Tick **Order … anyway** to go ahead.
- A board size not found in the picker has to be added first on Stock (see
  [Add or edit a stock part](add-or-edit-a-stock-part.md)).
- The price is never reset when you change the quantity.
- A sundry PO's **Sales order** must be an order that exists ("Order … was not found"
  otherwise). It is a reference: the PO's Details and the printed PO ("Our order") give the
  number, the PO's lines show under **Purchase orders** on the order, and the
  [PO order book](po-order-book.md) shows it in its **Sales order** column. It adds nothing to
  a job's cost and holds no stock: for that, give the line its **Job**. Change or clear it with **Edit** on the PO. To have a
  supplier do a step of a job, use **Send to a supplier** on the job instead (see
  [Send work out](../production/outwork.md)).
- Printing or sending the PO locks it; see [Send a PO](send-a-purchase-order.md).

- A line's **Job** is a job number that exists and isn't cancelled. What is received on the line, at
  its price, shows in the job's **Cost so far** and margin under **Outwork and sundries**. It holds
  up nothing on the job. It can be [named or changed](change-or-cancel-a-po.md#unlock-a-printed-po)
  after the PO is sent, without unlocking it. A line for an item kept in stock has no Job box: its
  cost reaches a job when it is issued.

## Coming from the old system

Replaces the sundry PO (`POPt001`, `POPt001b`), stocked-product PO (`PCKt016`, `PCKt016a`) and
stock board orders (`PCKt005`) with one dialog. Department, cost centre and nominal are free
text (the ledger is in QuickBooks). One optional exchange rate is held on the PO; there is no
rate table. RL One fetches the Bank of Canada's daily US dollar rate (see
[Quoting rates and settings](../estimating/quoting-rates.md)) and offers it on new US$ POs.
Use **Sales order** where you filled in the sundry PO's **Manual Order** box with an order
number; RL One checks the order exists. **Add standard note** replaces the **Std Narr**
button and the standard notes A to D (`PCKm013`): there can be any number of notes, on any
type of PO, and a note is added to what is typed.

## Related

- [A purchase order's page](purchase-order-page.md)
- [Change or cancel a PO](change-or-cancel-a-po.md)
- [Supplier prices](supplier-prices.md)
- [Re-order stock sheets](reorder-stock-sheets.md)
- [Code tables](../general/code-tables.md)
