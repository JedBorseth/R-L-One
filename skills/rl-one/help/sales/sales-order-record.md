---
title: A sales order
summary: One order's lines and what has shipped, its line changes, call-offs, shipments, invoices, charges, details and status link, and what you can do to each line.
screens: ["/orders/$orderNo"]
roles: [sales, estimating, production, shopfloor, purchasing, accounts, manager, admin, readonly]
---

# A sales order

Everything about one order. Open it from [Sales orders](sales-orders.md), a customer's Orders
tab, or any order number shown as a link. The address is `/orders/300052`.

## Where

Sales → Sales orders → click the order. Needs `orders.view`.

## The header

The customer's PO with our order number beside it, the status (Open, Late, Complete or
Cancelled), and the customer (a link to its record, with **Cash account** when set). An order
in US dollars shows **In USD**, and its prices and values are in US dollars
([Orders in US dollars](orders-in-us-dollars.md)). **Price typed** marks an open line at a price
nothing on file gives, and **Price hold** an order [held for a price
dispute](hold-for-a-price-dispute.md). **Shipped, not all delivered** replaces Complete while a load was short, refused or came back, and
**Closed short** when a line was closed before all of it shipped.
**To be paid** marks one that can't ship until its payment is
[recorded](orders-paid-before-shipping.md). **Cross-border** marks an order with a line that ships
outside Canada: its BOL prints with a [commercial invoice for
customs](../despatch-finance/print-a-bol.md#shipping-to-the-us).

Buttons:

- **‹ 3 of 57 ›**: the previous or next one in the list you came from ([Lists and tables](../general/lists-and-tables.md)).
- **Print all job sheets (3, 1 printed before)**: every open job's sheet in one print, in line
  order. Shown to staff who can release jobs to the floor (Order desk, Production / Planning,
  Manager, Admin), while the order has open jobs. See
  [Print job sheets](../production/print-job-sheets.md#every-job-on-a-sales-order).
- **Repeat order** (`orders.edit`): a new order with this one's lines at today's prices. See
  [Repeat an order](enter-a-sales-order.md#repeat-an-order).
- **Order acknowledgement** (or **Acknowledgement** once sent): see
  [Send an order acknowledgement](order-acknowledgement.md).
- **More order actions** (the three dots, `orders.edit`): **Change customer…**
  ([Change an order's customer](change-an-orders-customer.md)), **Hold for a price dispute…**
  ([Hold an order or invoice](hold-for-a-price-dispute.md)) and **Cancel order…**
  ([Cancel an order](cancel-an-order.md)).

A blue line under the header offers the **next step** you can take, the first of these that
applies:

- **1,000 ready to ship**: finished stock is on a pallet, and not promised to an order due first. **Ship this order** opens
  [Shipping](../despatch-finance/despatch-order-lines.md) on this order with its lines picked. It
  says so if the customer is on stop, or opens the draft BOL the lines are already on.
- **The customer hasn't been sent an acknowledgement yet** (orders under two weeks old):
  **Send acknowledgement**.
- **Job … can't start until its sheet is printed** (orders under two weeks old): **Print job
  sheet**, for every line's job at once.
- **Invoice … is waiting to be issued**: **Open invoice**.
- **70 in stock, but promised to orders due first**: free stock goes to the order due first. **Ship
  this order** still ships it from this one.

Under the header are the order's tabs, **Details**, **Documents**, **Comments**, **History** and
**Notes**. A tab with something in it is tinted and shows how many; see
[A record's tabs](../general/record-tabs.md).

## Details

Figures: **Order value** (or **Ordered** quantity without `prices.view`), **Outstanding**,
**Next due** and **Open lines**. **Outstanding** is the value still to be shipped and invoiced, so
it leaves out Make only lines, which are never invoiced. Under it, a bar and a percentage say how much
of what was ordered has shipped ("80% shipped"). A line [closed short](../despatch-finance/part-shipments-and-over-under.md#close-a-line-short)
never counts as shipped in full: "100 of 125 shipped, closed short". On a cancelled order, **Order value** says
how many lines were cancelled, and what of its charges was billed and not billed.

Above the lines, notices when something needs deciding:

- **Not all delivered** (amber): each BOL that was delivered short, refused or not delivered, with how
  many arrived and how many are outstanding. The line's status and the shipment say so too, the status with why
  and when it goes again ("Came back: Customer closed. Going again 01/04/27 on RT-103"). It goes when the
  load is delivered, returned, credited or
  [closed](../despatch-finance/deliveries-with-a-problem.md).
- **On hold for a price dispute** (amber): what is in dispute, who held it and when. **Clear hold**
  lets its invoices be issued again.
- **Line 1: price change awaiting approval** (amber): the line was switched to a new version
  whose price differs, by someone without `prices.edit`. The line keeps its price until someone
  with `prices.edit` presses **Approve new price** or **Keep old price**.
- **Line 1 is for ZZ100; ZZ100.1 is the latest approved version** (blue): **Switch to latest
  version** moves the line and its unstarted job to it; a grey notice with a lock says why the
  line stays (its job has started, or part has shipped). See
  [Change an order line's item or version](change-a-line-item.md).
- **Die ZZ-101 needs repair: Rule broken** (red, open orders): a line's item uses a die or plate
  set flagged as needing repair. It lists the lines and jobs that need it and, once there is
  one, the PO it went out for repair on. It goes when the die is marked repaired. See
  [Flag a die or plate for repair](../production/die-or-plate-repairs.md).

- **Billed, not shipped**: goods billed ahead that will not ship, or a deposit left over. Accounts
  [credit the difference](../despatch-finance/invoices.md#billed-not-shipped).

Then the panels:

- **Lines**, one line each: #, Part, Description, **Type** (Make only, Sell from stock…), Ordered,
  Shipped, **To ship**, Price, Value, Due and Status. Price and value are hidden without
  `prices.view`. Click a line to open its menu. **Add line**, under them, adds more there (open
  orders, `orders.edit`): see [Add lines to an open order](add-lines-to-an-order.md). More columns show only when a line has something
  in them:
  - **Customer ref** (what the customer calls the item, BOX32) and **Line flags** (Exact
    quantity, Disposable pallets…).
  - **Job**, **Production**, **Made**, **To stock**, **Job sheet** and **Board**: see
    [A line's job](#a-lines-job).
  - **Invoiced ahead**: how many were billed on a manual invoice before they shipped.
  - **Next delivery**: the next call-off's day, when it isn't the line's own due date.
  - **Trip**: an open line planned on a delivery trip shows **Planned on RT-105** and the trip's
    day (**Out on RT-105** once the truck has left); with `despatch.view` the trip number opens
    that day's trip board on the trip. It goes when the line has shipped in full or comes off
    the trip.
- **Line changes**: every quantity, due date and price amendment, newest first.
- **Kit on line n**: each kit's components and their progress (kits only).
- **Outwork**: items, or steps of their jobs, that suppliers do for this order.
- **Call-off schedules**: lines delivered in instalments ([Schedule call-offs](call-offs.md)).
- **Complaints**: what the customer [complained about](complaints.md), on this order or with it as
  the redo. **Raise complaint** starts one.
- **Shipments**, **Returns** and **Invoices** raised for the order (for staff who may see them).
  Each BOL shows its number, day, pieces, how many lines, the carrier, the delivery trip it went
  on (**RT-105**, which opens that day's trip board on the trip), how the delivery went if anything
  was wrong, its invoice and the total with
  tax. The BOL, trip and invoice are links. **All shipments** and **All invoices**
  open those lists for this order only.
- **Purchase orders**: PO lines raised for the order, such as board for its jobs, bought-in
  goods, or a sundry PO that names the order: the PO, supplier, the order line and job it is for, quantity, due date and status (for
  staff with `purchasing.view`).
- **Deposits**: what was billed before the goods ship, what the order's invoices have taken off and
  what is left ([Take a deposit](../despatch-finance/deposits.md)). For staff with `invoicing.view`.
- **Details**: customer, account, order date, **Customer PO** (pencil to edit; "Required, not given" when the customer wants one on every
  order), **Ordered by** (the customer's contact who placed it), **Quote** (the quotes it was
  priced on, each a link), acknowledgement (Not sent, sent date, or **Changed since sent**),
  **Delivery** (pencil to edit, with **Ordered by**), entered and last change.
- **Customer status link**: [Send a customer an order-status link](order-status-links.md).
- **Charges**: plates, dies, pallets and other extras ([Charges on an order](order-charges.md)).

## The other tabs

- **Documents**: the customer's PO and other [files](../general/files-on-records.md) (needs the
  right to see contact details).
- **Comments**: the [conversation about the order](../general/comments-and-notifications.md).
- **History**: who changed what on the order.
- **Notes**: the **Special instructions** for this order only and, under them, the customer's
  **standing instructions** (what applies to every order, from the customer's record), when it
  has any.

## A line's job

A Make & sell line has a job that makes it. The **Job** column holds its number: click it to open
the job. The columns after it say how far the job has
got, so "where's my order?" can be answered without opening the job:

- **Production**: the machine the job goes to next, such as "Next: Jumbo", then "On Jumbo" once
  work on that step has started. Other wordings: "Next: a supplier" and, once goods are sent out,
  "At a supplier" (a step done outside), "No route yet" (the job has no steps, so it is on no machine),
  "Every step done" (made, not yet booked to stock), "Complete" and "Job cancelled".
- **Made**: how many are made of the job's quantity ("0 of 550"), the good quantity booked on the
  job's last step. **To stock** is how many of a complete job went into stock.
- **Job sheet**: **To print** or **Printed**, as on the job page. Printed means the job has
  been released to the floor; hover it for when.
- **Board**, while the job is open: Board to order, Board from stock, Board due
  12/20/26, Board late, Board in, not issued, or Board issued. A dash shows for a job that needs
  no board. **Board 01/25/27, after it is due** in red means the board is expected after the line's
  due date, and the top of the order says so too: agree a new date or press the supplier.
- **Planned late**: when a job's last step is planned after the line is due, the top of the order says
  "Line 1 is due 01/08/27, but job … is planned to finish on Gluer 01/12/27", and so does the page you
  get on entering the order. The same jobs are on **At risk**. A due date the job can't finish on is said
  there too: a holiday, a weekend, or any other day its last machine is closed on the
  [production calendar](../production/production-calendar.md). It names the machine when the rest of the
  plant works that day.

A kit line shows its kit job, with a line of its own under it for each component's job. A line
from stock or bought in has no job and shows a dash in these columns.
They update by themselves as the floor books work.

## A line's menu

Shown to staff who may use each item:

| Item | What it does | Needs |
| --- | --- | --- |
| Open item n | Opens the item (spec). | |
| Open job n | Opens the line's job. | `production.view` |
| View job sheet | Opens the job's docket in a side panel, without leaving the order. Viewing records nothing. | `orders.view` |
| Print job sheet (or Reprint job sheet) | Opens the job's [print page](../production/print-job-sheets.md); printing there records the print, as from the job. | `production.edit` |
| Amend quantity, date or price… | [Amend an order line](amend-an-order-line.md) | `orders.edit` |
| Edit PO, ship-to or description… | [Change an order's details](change-order-details.md) | `orders.edit` |
| Change item or version… | [Change an order line's item or version](change-a-line-item.md): moves the line and its unstarted job to the corrected item. | `orders.edit` |
| Buy from a supplier… | Raises outwork or a bought-in PO for what is left to ship. | `purchasing.edit` |
| Roll back price increase… | [Roll an order back](roll-back-a-price-increase.md) | `prices.edit` |
| Cancel line… | [Cancel an order line](cancel-an-order-line.md) | `orders.edit` |

A line with several jobs (a kit) lists these job items under each job's number.

Printing a job sheet releases the job to the floor, so **Print job sheet** is only for
Order desk, Production / Planning, Manager and Admin; anyone who can see the order can view the
sheet.

## Good to know

- The coloured dots after a line's part number are the item's [item flags](../estimating/item-flags.md); hover over one for its name.
- An order can't be deleted. [Cancel it](cancel-an-order.md) instead; when every line is
  cancelled the order is Cancelled.
- A complete or cancelled order can't take new lines: enter a new order.
- "Order … doesn't exist" means the number is wrong; find it in the order book.

## Coming from the old system

Replaces the Sales Order screen (`PCKt014`): amend header and lines, add and cancel lines, and the
acknowledgement.

## Related

- [Sales orders](sales-orders.md)
- [Order schedule](order-lines.md)
- [Shipping](../despatch-finance/despatch-screen.md)
