---
title: Your dashboard
summary: The home page each role opens on, the tabs for people with several roles, the buttons at the top, and Customize to choose your own panels.
screens: ["/"]
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly]
---

# Your dashboard

The dashboard is RL One's home page. It greets you, shows today's date, and puts the work your
role acts on first.

## Where

Overview → **Dashboard**, or click **RL One** at the top of the sidebar.

## Which dashboard you get

| Dashboard | For | Says |
| --- | --- | --- |
| Overview | Admin, Manager, Order desk, Read-only | "Here's how the plant and the order book look today." |
| Sales | Sales / CSR | "Your follow-ups, the orders to confirm and what customers are waiting for." |
| Quoting | Quoting | "Quotes and items waiting on you, and how the pipeline looks." |
| Production | Production / Planning | "What's behind, what's coming up and how the machines did this week." |
| Shop floor | Shop floor | "The jobs behind, the board to issue and the work booked to stock." |
| Purchasing | Purchasing, Warehouse / Shipping | "Board and parts to order, goods due in and what's ready to go out." |
| Accounts | Accounts | "Invoices to issue and post, the period you're in and who's on stop." |

- The line in "Says" shows only with [compact view](find-your-way-around.md#compact-view) off.
  In compact view the greeting has just the date beside it.
- **Several roles**: you get a tab for each dashboard, starting on the first in the order above
  the roles are listed (Sales before Production). Click a tab to switch.
- **Admins and managers** get every dashboard as a tab, starting on Overview.
- RL One remembers the tab you picked last, on that computer, and opens on it next time.
- **Drivers** have no dashboard: RL One opens on driver mode. An **Outside designer** has none
  either: RL One opens on their one page, [Design requests](../sales/design-requests.md).
- **Order desk** opens on Overview, with every hand-off from quote to invoice. **Warehouse /
  Shipping** opens on Purchasing and sees the queues it can clear there (goods due in, lines
  ready to ship, trips, proofs of delivery), not the buying ones.

## What's on it

1. **Waiting on you**: counts of the work that is your turn, each opening the list behind it
   ([Waiting on you](waiting-on-you.md)).
2. Panels and figures for your role: late work, orders taken, sales, production load, orders
   by stage, suppliers' on-time deliveries, stock below minimum, accounts on stop, the morning
   numbers; on Sales also your orders due this week and where production has got to, the
   orders you follow, the quote follow-ups due,
   the quotes ready to send and the lead times ([Dashboard panels](dashboard-panels.md)).
3. Buttons at the top right for the screens your role opens most: **CRM** and **Order book**
   for Sales; **Items** and **Quotes** for Quoting; **Jobs** and **Planning board** for
   Production; **Goods in** and **Purchase orders** for Purchasing; **Accounting calendar** and
   **Invoices** for Accounts; **Production** and **Order book** on Overview. The Shop floor
   dashboard has big shortcuts instead: **Machine tablet**, **Bookings**, **Planning board** and
   **Jobs**.

## Getting back to the dashboard

Whatever you open from the dashboard (a **Waiting on you** count, a panel's row or figure,
**View all**, or a button at the top) shows **← Dashboard** above its title, and **Dashboard**
leads the breadcrumbs at the top of the page.

- Click either to go back. The dashboard comes back as you left it: the same tab, scrolled to
  where you were.
- It stays while you change that screen's tabs and filters. A record you open from there (an
  order in the list, say) has its usual breadcrumbs instead; go back to the list to find
  **← Dashboard** again.
- The browser's back button works too.
- A screen opened any other way (the sidebar from another screen, a bookmark, a link someone
  sent) has no **← Dashboard**.

## Choose your own panels

1. Click **Customize** at the top right.
2. In **Customize your … dashboard**, tick the panels you want and untick the ones you don't.
   Use the up and down arrows to move a panel.
3. Click **Save**.

- It is saved for you, on that dashboard, so it follows you to any computer. Nobody else's
  dashboard changes. With several dashboards (tabs), each is arranged on its own.
- A new panel added to RL One joins your role's default. If you have your own layout, tick it in
  **Customize** to see it.
- Only panels you're allowed to see are offered: money panels need the right to see selling
  prices; Ready to send and Quote follow-ups are for people who send quotes.
- **Reset to the … default** puts back your role's panels (greyed while you haven't changed it).
- Panels sit two to a row on a wide screen; a wide panel (Waiting on you, Orders I'm following, Quote figures,
  Recent orders, Morning numbers) takes the whole row.
- An admin previewing a role sees that role's default and has no Customize.

## Good to know

- The coloured dots beside the most overdue jobs and order lines are the items' [item flags](../estimating/item-flags.md).
- The dashboard [updates itself](live-updates.md); leave it open all day.
- A dashboard only chooses what to put first. Your permissions still decide what each panel
  shows: money needs the right to see selling prices.
- The panels listed in [Dashboard panels](dashboard-panels.md) under "On" are each role's
  default.
- The tab you pick is in the address (`?dashboard=production`), so you can bookmark it.

## Coming from the old system

The old system opened on its menu; it had no home screen of figures or work queues, so nothing
to customize.

## Related

- [Follow orders to delivery](../sales/follow-orders.md)
- [Waiting on you](waiting-on-you.md)
- [Dashboard panels](dashboard-panels.md)
