---
title: Dashboard panels and morning numbers
summary: What each panel and figure on the dashboards shows (board decisions sent back, late, at risk, orders taken, sales, load, stock below minimum, on stop, accounting period, orders by stage, supplier on-time, morning numbers, my orders this week, orders I'm following, quote figures, quote follow-ups, ready to send, lead times).
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Dashboard panels and morning numbers

Under **Waiting on you**, each dashboard shows the panels its role uses. Most rows and figures
open the list or report behind them. "On" is where each panel shows by default; anyone can add
or remove panels with **Customize** ([Your dashboard](dashboard.md)).

## The panels

| Panel | Shows | On |
| --- | --- | --- |
| Morning numbers | The plant's daily figures (below) | Overview, Production, Shop floor |
| Orders I'm following | The orders you starred, each line from the customer's PO to delivery; or your customers' if you are linked to a rep ([Follow orders](../sales/follow-orders.md)) | Sales |
| Orders by stage | How many open sales orders are waiting for materials, waiting for production, in production, ready to ship or part shipped (below) | Overview, Production |
| Board decisions sent back | Jobs the board decider sent back to the office with a question: the job, customer, **Customer due**, the question, who sent it back and when, and **Board needed by**. **Answer** types the answer and sends the job for a decision again; it then leaves the panel. Hidden when there are none. For the office (`orders.edit` or `purchasing.edit`) ([Board decisions](../purchasing-stock/decide-where-board-comes-from.md#send-back-with-a-question)) | Overview, Sales, Purchasing |
| Print board orders | How many board POs wait to be printed or sent on each tab of [Print board orders](../purchasing-stock/print-board-orders.md), Stock board and Job orders; click one to open that tab. Needs `purchasing.edit` | Overview, Purchasing |
| Supplier on-time | Which suppliers deliver by the due date, worst first, and how long each takes (below) | Overview, Purchasing |
| Late | Open jobs and order lines past their due date, most overdue first (jobs only on Shop floor) | Overview, Sales, Production, Shop floor, Purchasing |
| At risk | Jobs that **will be late** (the last step is planned after the due date), so there is time to act, and jobs **already late** with the machine each is at. Order lines nobody is making are in both lists too: goods on a PO expected after the line is due, and any line past its date, with its PO and when that is expected, "Made, not shipped" or "No job or PO". Click a job's **due date** to give it a new one, with why. **Runs before its goods are in** lists jobs planned before their board, or their work back from a supplier, is due. **Later than promised** lists every order line given a later date than the customer was promised, made here, bought in or from stock: customers who don't know yet first, with whom to call and **Mark told**, then the **Next step** and whose job it is: click it, or **Set**, to change it. In a narrow panel the job, the promised date and whom to call are in the tooltips. The same list is under the planning board, and is what Claude gives when asked what needs attention. Needs `production.view` | Overview, Sales, Production |
| Orders taken | Orders received today, this week and this month (cancelled left out) and the open order book; each opens the orders it counts | Overview, Sales, Quoting |
| Sales this month, Jobs in production, To issue | Headline figures | Overview (Accounts: sales and to issue) |
| Net sales | Invoiced goods less credit notes, by month, last 12 months | Overview, Accounts |
| Top customers | Net sales by customer, last 12 months | Overview, Accounts |
| Order intake | Value of orders received by month | Overview, Sales, Quoting |
| Production load | Jobs planned or due each day, next 14 days | Overview, Production, Shop floor, Purchasing |
| Needs attention | Things to chase today: late orders, late jobs, parts below minimum, customers on stop, invoices to post to QuickBooks | Overview, Sales, Production, Purchasing |
| Recent orders | The latest sales orders with customer, date and next due | Overview, Sales, Quoting |
| Below minimum stock | Parts under their minimum | Production, Purchasing |
| On stop | Customers whose orders and shipments need a credit override | Accounts |
| Accounting period | The open period invoices go into, days to period end, still to issue | Accounts |
| My orders this week | Your customers' open orders due in the next 7 days or late, and where production has got to with each (below) | Sales |
| Quote figures | Drafts in progress, Waiting on customer, Weighted pipeline, Win rate, Needs my approval | Sales, Quoting |
| Quote follow-ups | Your sent quotes due a chase today or earlier, in two groups: first follow-up and second follow-up (below) | Sales |
| Ready to send | Your draft quotes (or everyone's) that are priced and approved, or don't need approval, and not marked sent yet (below) | Sales |
| Lead times | New orders' lead time, and the jobs in the plant (below) | Sales |
| Shortcuts | Big buttons: Machine tablet, Bookings, Planning board, Jobs | Shop floor |

## Orders by stage

A ring of every open sales order, with the number in the middle and each stage's count and share
beside it. It counts **orders**, not lines, each once.

| Stage | Means |
| --- | --- |
| Waiting for materials | The job's board isn't here (or there are no free stock sheets of its size), or the goods are bought in or sold from stock and there aren't enough in stock |
| Waiting for production | The board is here, or the job needs none, and the job hasn't started |
| In production | The job has started and isn't all in stock |
| Ready to ship | Stock (less what orders due first need) covers what is left to ship, or the job is finished and some is in stock; nothing has shipped |
| Part shipped | Something has shipped and the order is still open |

- An order with lines at different stages counts where its **furthest-behind** line is. One that
  has shipped anything counts as Part shipped, whatever its other lines are waiting for.
- A kit has started once any of its component jobs has.
- Jobs brought over from the old system count as having their board.
- Click a stage for its orders on Sales orders, everyone's: as many as the stage counts.
  Part shipped has no list of its own.

## Supplier on-time

The share of purchase order lines suppliers delivered on or before their due date, this month and
last month, then each supplier over both months, lowest share first: **Lines in**, **On time**,
**Avg days late** (when late) and **Avg days to deliver** (from ordering to the last delivery).
Click a supplier to open its page, which shows the same figures; click the number under **Overdue** (there when any supplier
has some) for the lines to chase. Needs `purchasing.view`.

How a line counts:

- It is **received** when it is complete: all in, or closed short. It counts once, on the day of
  its last delivery, so a line delivered in parts is late if the last part was.
- **Overdue** lines, past their due date and not all in, count as late in this month's figure,
  however old. Close or cancel a line that will never come, or it counts against the supplier.
- Lines with **no due date** can't be on time or late. They count only in Lines in and Avg days to
  deliver.
- **Cancelled** lines, cancelled receipts and lines closed with nothing received are left out.
- **Outwork** counts too: received is the day the work came back.
- Days are calendar days. There is no tolerance: one day after the due date is late.

## Quote follow-ups

Marking a quote sent raises two CRM follow-ups, for the account's rep when they are linked to a
member of staff, else for the quote's author: one 5 working days later and a
second 10 working days later (the days are in the quoting settings;
[Send a quote](../estimating/send-a-quote.md)). Once one falls due it shows here, under
**First follow-up: 5 working days after sending** or **Second follow-up: 10 working days after
sending**, most recently sent first. Each row shows the quote number, customer, title and when
it was sent; click it to open the quote. The heading counts them.

- It shows follow-ups assigned to you. Tick them off in [CRM tasks](../sales/crm-tasks.md) as
  you do them: done ones leave the panel.
- Won, converted or lost, the quote's follow-ups complete themselves and leave the panel.
- Nothing is sent to you: the panel and **My follow-ups due** in Waiting on you are where they
  show.

## My orders this week

The open orders of the customers you are the rep for, with a line due in the next 7 days or
already late. A line across the top counts them: how many are due, how many are late, and how
many are at each production stage ([Orders by stage](#orders-by-stage) says what each means).
Then the orders, the soonest due first (late ones in amber), each with its customer, PO, due date
and stage. It shows eight; **View all** opens Sales orders on **Due this week** with the rest.

- **Mine** (the default) lists your customers' orders; **Everyone** lists every rep's. This
  browser remembers your choice.
- You are a rep when an admin sets your **Sales rep** in
  [User preferences](user-preferences.md). Until then the panel is called **Orders this week**
  and lists everyone's.

## Ready to send

Quotes you can send now: drafts that are priced, checked if Claude converted them, and approved
(or not needing approval under the quoting settings). Shows the newest eight, with an
**Approved** badge on the ones an approver approved, and the top value if you see prices.
Click a row to open the quote and send it (**Send 4 prices**). **View all** opens the Draft tab of Quotes.

- **Mine** (the default) lists the quotes you started, like Quote follow-ups beside it;
  **Everyone** lists everyone's. The heading counts what is listed. This browser remembers
  your choice.

## Lead times

- **New orders**: the sales lead time from [Lead times](lead-times.md), with the due date an
  order taken today gets (never a day the plant is closed). "Not set" when it is 0: due dates are then typed on each order. The
  line under it says to set it on Setup → Document numbers, as a link for Admin and Manager.
- **In the plant**: open and running jobs, and how many are past due, to judge how busy the
  plant is.
- The line under the title says when the lead times were last set; **Change** (Admin, Manager)
  opens Setup → Document numbers.

## Morning numbers

The owner's daily figures, under the work queues:

- **On-time shipping**, this week and this month: deliveries that arrived on or before their due date
  ("3 of 4 on or before due"). A carrier's load counts by its ship date. One on our truck or to be
  picked up isn't counted until someone records it as delivered or its due date passes; then it is late. When we moved a date, the day first promised counts, not the new
  one, unless the customer asked for it or the first date was a mistake. A delivery that is late now
  and not all shipped counts as late too, however old, by the date it is due now. Those due before the
  week or month began are named ("28 carried over from December, still not all shipped"), and while
  there is nothing else to count there is no percentage. It opens
  [On-time shipping](../despatch-finance/report-on-time-shipping.md), which lists them.
- **Downtime** this week, with the top reason and the machine with most down hours.
- **Quotes won** this week and this month, and their value. It opens the quotes the customer accepted
  this week.
- **Efficiency**, last seven days: standard hours over hours booked. It is the total of the
  [Production efficiency](../production/report-production-efficiency.md) report for the same days, which
  it opens: steps with no run speed or no hours booked are left out.
- **Revenue per labour hour**, month to date, against the target an admin sets on
  [Company details](company-details.md) ("No target set" until then).
- **Redo material**, this week and this month: what the material issued to jobs that make goods
  again cost, and how many jobs. It opens [Redo cost](../production/report-redo-cost.md).

Everyone who sees production gets downtime and efficiency. On-time shipping needs the right
to view shipments. Quotes won and revenue per labour hour need the right to see selling prices, so Shop floor,
Production, Purchasing, Warehouse / Shipping and Read-only never get them. Redo material needs the
right to see costs.

## Good to know

- Money (sales, order book value, intake) shows only to staff who can see selling prices; others
  see counts, such as "Open orders" in place of "Open order book".

## Coming from the old system

The old system had no home screen of figures. Supplier on-time takes the place of P/O Supplier
Performance (`PCKp018`), a printed report. The morning numbers follow rl-erp's home screen.

## Related

- [Your dashboard](dashboard.md)
- [Waiting on you](waiting-on-you.md)
