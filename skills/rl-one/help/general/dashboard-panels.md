---
title: Dashboard panels and morning numbers
summary: What each panel and figure on the dashboards shows (late, orders taken, sales, load, stock below minimum, on stop, accounting period, morning numbers, quote figures, quote follow-ups, ready to send, lead times).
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
| Late | Open jobs and order lines past their due date, most overdue first (jobs only on Shop floor) | Overview, Sales, Production, Shop floor, Purchasing |
| Orders taken | Orders received today, this week and this month (cancelled left out) and the open order book | Overview, Sales, Estimating |
| Sales this month, Jobs in production, To issue | Headline figures | Overview (Accounts: sales and to issue) |
| Net sales | Invoiced goods less credit notes, by month, last 12 months | Overview, Accounts |
| Top customers | Net sales by customer, last 12 months | Overview, Accounts |
| Order intake | Value of orders received by month | Overview, Sales, Estimating |
| Production load | Jobs planned or due each day, next 14 days | Overview, Production, Shop floor, Purchasing |
| Needs attention | Things to chase today: late orders, late jobs, parts below minimum, customers on stop, invoices to post to QuickBooks | Overview, Sales, Production, Purchasing |
| Recent orders | The latest sales orders with customer, date and next due | Overview, Sales, Estimating |
| Below minimum stock | Parts under their minimum | Production, Purchasing |
| On stop | Customers whose orders and despatches need a credit override | Accounts |
| Accounting period | The open period invoices go into, days to period end, still to issue | Accounts |
| Quote figures | Drafts in progress, Waiting on customer, Weighted pipeline, Win rate, Needs my approval | Sales, Estimating |
| Quote follow-ups | Your sent quotes due a chase today or earlier, in two groups: first follow-up and second follow-up (below) | Sales |
| Ready to send | Your draft quotes (or everyone's) that are priced and approved, or don't need approval, and not marked sent yet (below) | Sales |
| Lead times | New orders' lead time, the lead time on quotes, and the jobs in the plant (below) | Sales |
| Shortcuts | Big buttons: Machine tablet, Bookings, Planning board, Jobs | Shop floor |

## Quote follow-ups

Marking a quote sent raises two CRM follow-ups for its author: one 5 working days later and a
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

## Ready to send

Quotes you can send now: drafts that are priced, checked if Claude converted them, and approved
(or not needing approval under the quoting settings). Shows the newest eight, with an
**Approved** badge on the ones an approver approved, and the top value if you see prices.
Click a row to open the quote and **Mark sent**. **View all** opens the Draft tab of Quotes.

- **Mine** (the default) lists the quotes you started, like Quote follow-ups beside it;
  **Everyone** lists everyone's. The heading counts what is listed. This browser remembers
  your choice.

## Lead times

- **New orders**: the sales lead time from [Lead times](lead-times.md), with the due date an
  order taken today gets. "Not set" when it is 0: due dates are then typed on each order. The
  line under it says to set it on Setup → Document numbers, as a link for Admin and Manager.
- **On quotes**: the lead time printed on the customer's quote (quoting settings).
- **In the plant**: open and running jobs, and how many are past due, to judge how busy the
  plant is.
- The line under the title says when the lead times were last set; **Change** (Admin, Manager)
  opens Setup → Document numbers.

## Morning numbers

The owner's daily figures, under the work queues:

- **On-time shipping**, this week and this month: deliveries shipped on or before their due date
  ("3 of 4 on or before due").
- **Downtime** this week, with the top reason and the machine with most down hours.
- **Quotes won** this week and this month, and their value.
- **Efficiency**, last seven days: standard hours over hours booked on finished job steps.
- **Revenue per labour hour**, month to date, against the target an admin sets on
  [Company details](company-details.md) ("No target set" until then).

Everyone who sees production gets downtime and efficiency. On-time shipping needs despatch
view. Quotes won and revenue per labour hour need the right to see selling prices, so Shop floor,
Production, Purchasing and Read-only never get them.

## Good to know

- Money (sales, order book value, intake) shows only to staff who can see selling prices; others
  see counts, such as "Open orders" in place of "Open order book".

## Coming from OrderlineBOX

OrderlineBOX had no home screen of figures. The morning numbers follow rl-erp's home screen.

## Related

- [Your dashboard](dashboard.md)
- [Waiting on you](waiting-on-you.md)
