---
title: Dashboard panels and morning numbers
summary: What each panel and figure on the dashboards shows (late, orders taken, sales, load, stock below minimum, on stop, accounting period, morning numbers, quote figures).
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Dashboard panels and morning numbers

Under **Waiting on you**, each dashboard shows the panels its role uses. Most rows and figures
open the list or report behind them.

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
