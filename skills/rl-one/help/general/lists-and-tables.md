---
title: Lists and tables
summary: Search, filter, sort, scroll through and open rows in any list; the search box and headings stay in view, and the address keeps your view for Back and shared links.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly, driver]
---

# Lists and tables

Most screens are a list: sales orders, jobs, purchase orders, stock. They all work the same way.

Dates show as month/day/year, two digits each: **12/11/26** is December 11, 2026. Times
follow the date (12/11/26 2:05 p.m.). Only a few headings spell the day out, such as the
dashboard greeting and the morning plan's title.

## Hide the figures above a list

Most lists have figures, and some have charts, across the top. **Hide figures**, at the top right
of them, folds them away so the list starts near the top of the screen; **Show figures** brings
them back.

Your choice is remembered for you on this computer, for each screen on its own: hide them on
Sales orders and Purchase orders still shows its own. The main figures are on the
[dashboard](dashboard.md) too.

## Search and filter

- **Search…** box at the top: type part of a number, code, name or reference. The list narrows as
  you type.
- **Filter buttons** (dashed outline, such as **Status**): click one, tick the values you want
  (you can tick several), click away. The button shows what you picked. Untick to remove.
- **Reset** clears the search and every filter at once.
- Some screens have their own extra filters above the list (a date range, a customer). They work
  the same way.
- **Period**, beside a From and a To date, sets both at once: **This week** (Monday to Sunday), **This
  month**, **Last month**, **This year** or **Last year**. It shows the period the two dates are, or
  **Other dates**. On a list, **All dates** takes the dates off again. Invoices and Quotes have it beside
  their dates too.

## Sort

Click a column heading to sort by it; click again to reverse; a third time to stop sorting by
it. An arrow shows which way it's sorted. Every heading sorts, in lists and in the tables on a
record, except a column of buttons or boxes to type in and a table whose order is the point (a
job's steps). Names and other words sort by the alphabet, capitals or not. Rows with nothing
in the column come last, whichever way it is sorted. On a long list the first click may take
a moment: it loads the rest of the list first, so the whole of it is sorted.

## Choose columns

**View → Columns** shows or hides columns.

## On a narrower screen

Every record is one line, so you can read down a column (Board to order, with more to a job than
fits, has two). Lists fit the screen where they can. When
a list is too wide (a laptop, or the sidebar open), it first puts the column headings onto two
lines and cuts long text short, such as a description or a name, ending it in "…": point at it to
read the whole of it. If it still doesn't fit, it leaves out its least needed columns, and brings
them back when there is room again, or when a search or filter leaves rows that fit. A column with
a button, a tick box, a box to type in or a menu is never left out, nor are the ones you act on,
such as the status, the due date or what is left to ship, nor the amounts and quantities a list
is read for.

A date, a quantity, an amount, a code or an order, PO or item number is never cut short. When a
list still has too much to show, it scrolls sideways in its own box. A customer's own PO of twenty characters or more can be cut, like other text.

Nothing is lost:

- **View** says how many columns are hidden (**View 2 hidden**). Open it and tick a column to show
  it again; it then stays, even if the list has to scroll sideways.
- A table without a **View** button says under it what it left out, with **Show them**.
- Columns are left out on screen only: printing, **Export CSV** and a report's **Download CSV**
  keep every one. The columns a report adds up are the last to go.
- On a tight list a date leaves out its "in 5 days", and an amount in US dollars the Canadian
  figure beside it: point at it to read them. On a phone text wraps instead, between words, and a name too long for
  its column ends in "…".
- Folding the sidebar, or a wider window, gives the list room for more columns.

The planning board (its days, or its lane per machine) and the quoting rates' machine table
always scroll sideways: they have more than fits a laptop. On the week board and the rates table
the machine column stays in view as they scroll.

## Scroll through a list

- There are no pages: more rows appear as you scroll down. The foot of the list says how many
  there are ("First 50 of 214 suppliers", or "First 100 orders" on the longest lists).
  **Load more** there does the same. Tooling, reports, setup lists and Board inventory show their
  first 100 rows this way; totals, CSV files and printing always cover every row, and Ctrl+F
  brings them all in to search. On Board inventory, once a size is ticked, use **Load more** for
  the next rows, as Re-order sits under the list.
- The search box, filters, view tabs and column headings stay at the top as you scroll, so you
  can search, filter or sort from anywhere in the list. Doing so takes you back to its first row.
- On a phone the filters are one row: swipe it sideways for the rest. A wide table swipes
  sideways too, and its headings move with it.
- Search, filters and sort cover the whole list, not just the rows loaded so far.
- Lists don't stop at a number of rows: keep scrolling and the rest load. A screen with totals
  loads them all by itself and says "so far, loading more…" until it has; its **Print** and
  CSV buttons wait for that.
- How many rows load at a time can be set for you by an admin
  ([Your preferences](your-preferences.md)).

## Open a row

- Click anywhere on a row to open the record. The first column is a real link: Ctrl-click or
  middle-click opens it in a new tab, and Tab then Enter opens it from the keyboard.
- Some rows open a side panel instead of a new page; Enter or Space opens the focused one.

## Go to the next record without going back

On a quote, a sales order, an item or a customer, **‹ 3 of 57 ›** in the header goes to the previous
or next one in its list, as you last searched, filtered and sorted it. It works on Quotes, Sales
orders, Items and Customers.

- "100+" means the list has more; the arrows keep going past it.
- It isn't there for a record the list doesn't show, or before you have opened the list in this
  browser tab.
- A record that drops off the list while you have it open (a draft you just sent) keeps its place
  until you leave it.

## The address keeps your view

A main list keeps its search, filters and sort in the browser's address. So:

- Open a record, press **Back**, and you're on the same filtered, sorted list, where you left it.
- Copy the address (or ⌘K → **Copy link to this page**) to send someone the same view.
- Bookmark a view you use every day, such as your own open orders.

## Good to know

- Lists refresh by themselves when anyone changes something ([Screens update
  themselves](live-updates.md)). Rows can move while you look; your selection stays on the same
  record.
- Prices, costs and contact details are blank in a list when your roles don't show them
  ([Who sees prices, costs and contact details](prices-costs-and-contact-details.md)).
- Lists of records have an **Export CSV** button ([Export a list to CSV](export-a-list-to-csv.md)).

## Coming from the old system

The old system's enquiries had a "Max Search Results" setting per user. RL One loads long lists
without a cap; the admin-set **Rows to load at a time** only sets how many appear at once.

## Related

- [Export a list to CSV](export-a-list-to-csv.md)
- [Keyboard shortcuts](keyboard-shortcuts.md)
