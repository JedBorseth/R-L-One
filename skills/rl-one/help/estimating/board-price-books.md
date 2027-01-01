---
title: Board price books
summary: Each board supplier's price list as printed (grades by order-size tier, adders, surcharges, set-ups), which quotes and item costing price board from; with history and a price check.
screens: ["/setup/board-prices"]
roles: [manager, admin, estimating, purchasing, accounts]
---

# Board price books

One price book per supplier list, laid out the way corrugators publish prices: a grid of grade by
order-size tier, plus adders and upgrades, surcharges, small-sheet adders and set-up charges, in
CAD or US$. Quotes and item costing build every grade, liner and upgrade combination from these.

## Where

Setup → Board and styles → **Board prices**. Needs `costs.view` (Order desk, Quoting, Purchasing,
Accounts, Manager, Admin). Creating and saving books needs `rates.edit` (Quoting, Manager, Admin).

## The list

**Price books** has a row for each book: its name and code, linked supplier, how many grades and
tiers, currency, when its prices took effect, their age and whether it is active. **Stale** marks
a book whose prices are more than 90 days old. Click one to open it below the list.

## A book

The top line shows the effective date and age, **Inactive** if it is switched off, and whether it
is priced in US dollars (converted at the quoting FX) or Canadian dollars. A US dollar book has a C$ box under each
price: type in either. A stale book says to
ask the supplier for a current list.

**Supplier details and notes**: Supplier name, Currency, Effective date, **Linked supplier (for
POs)** and **Notes from the price list**.

Tabs:

| Tab | Holds |
| --- | --- |
| Base prices | The grid: one row per grade (Code), one column per tier, in the book's currency per MSF. Blank = price on request. **Paste new prices**, **Add grade**, **Copy grid** (to paste into Excel). A row with a **Quoted price** was added from a quote: it is the whole price of that one board in its own liner, with no adders, surcharges or set-up on top, and can have a **Good until** date, after which quotes warn. |
| Sheet limits | Per grade, the smallest and largest width and length and the score limits the supplier can run. Quotes warn when a sheet is outside one, has too many mill scores or has two too close. Blank = no limit. |
| Adders (n) | Adders and upgrades (white or coated tops, 33# medium, WRA, wax, coatings…), per MSF unless marked. **Charged** says per MSF, per medium or per liner; an optional adder charged per liner (or with "per liner" in its name) lets a quote put it on one liner or both. Put a white top's weight in its name ("White top #35" or "56# white") so quotes offer it as **35# white top** or **56# white top** under **Common upgrades**. **Flutes** limits an adder to those flutes (blank = every flute). An adder that applies when **Flute upcharge** is added to every board in its flutes without being picked: a mill that charges more for E flute gets one with Flutes `E`. |
| Tiers & rules | The supplier's order-size tiers, % surcharges, small-sheet adders and set-up charges. An insert charge on the book shows here too; a quote adds it only when **Add the supplier's insert charge** is ticked under its [Board prices](quote-editor.md). |
| History | Every earlier version, each with **Restore**. |
| Margins | Items and open quotes whose margin fell when the prices last changed ([more](update-board-prices.md#which-items-and-quotes-it-hurts)). |

**Price check** prices a board from the saved books the way a quote does, at an **Order size**
in MSF (1 MSF = 1,000 sq ft, which decides the tier).

Leaving the page, or opening another book, asks first while there are changes not saved. If
somebody else saves the book while you are changing it, a bar says so and your save is refused:
click **Discard** to see theirs, then make your change again.

Changes show **Discard** and **Save prices**; saving asks for a reason, kept with the previous
version in the history. **Deactivate** / **Activate** switches a book off or on. Quotes already saved
keep their price when a book is deactivated. **Price at today's costs** on one of them takes the board
from the cheapest other active list, and shows the old price beside the new before you save.

A new book is in use as soon as it is saved: deactivate it if it is only a trial. Every flute a book
names (on a grade, an adder or a surcharge) is offered on everyone's quotes, so one that is not a
standard flute or in Setup → [Flutes](flutes.md) is refused.

## Good to know

- Quotes priced from the moment you save use the new prices, or from the **Effective date** when it is
  after today ([Prices that start later](update-board-prices.md#prices-that-start-later)). Saved quotes keep theirs until
  recalculated; items keep theirs until [recosted](recost-items.md).
- Quoting, Managers and Admins (`rates.edit`) can also add one board from a quote
  ([Use a board that isn't listed](use-a-board-that-isnt-listed.md)).
- A book's price for a grade is by wall: single wall prices B, C and E flute (any single-wall
  flute) the same, double wall every double-wall flute. A grade's **Flutes** only matter when a
  row lists a flute on its own, at its own price: that flute prices from that row. A flute the
  grade doesn't list is never refused. Charge more for a flute with a **Flute upcharge** adder
  (or a % surcharge with its Flutes on Tiers & rules).
- **Auto — preferred, or cheapest** on a quote picks the book of the grade's
  [preferred supplier](board-grades.md#preferred-suppliers), if there is one and it makes the board,
  else the cheapest active book that does, converting US$ books at the quoting FX.
- A whole book can also be raised by a supplier increase from Sales → Price increases.
- The supplier prices on [Board grades](board-grades.md) are a different list, used for board
  purchase orders. When a supplier has none for a stock sheet's grade, Board inventory's re-order
  and a board PO's stock sheet line price it from the book linked to that supplier (**Linked
  supplier (for POs)**), one price break per tier (see
  [Re-order stock sheets](../purchasing-stock/reorder-stock-sheets.md)).
- **All changes** at the top lists every change to a book, scheduled books cancelled included, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

The old system held one price record per supplier and material with ten square-foot breaks, edited
in Adjust Material Prices (`PCKm011`) with no history. RL One keeps the supplier's list as
printed, versioned.

## Related

- [Update board prices](update-board-prices.md)
- [Quoting rates and settings](quoting-rates.md)
