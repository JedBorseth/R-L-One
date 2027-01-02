---
title: Command menu (⌘K)
summary: Press ⌘K or Ctrl+K to open any screen, find a record by number or name, start a new one, run an action, or find a help page.
screens: []
roles: [admin, manager, sales, estimating, production, shopfloor, purchasing, accounts, readonly, driver]
---

# Command menu (⌘K)

The command menu is the fastest way around RL One: one box that finds screens, records and
actions.

## Where

Press **⌘K** on a Mac or **Ctrl+K** on Windows, from any screen. Or click **Search…** in the
sidebar, or **Jump to…** in the top bar.

## Steps

1. Start typing: "Search screens, actions, orders, customers…".
2. Use the arrow keys to move, Enter to open, Esc to close.

You can press Enter before the results are in. Typed a number, the menu says **Opens as soon as it is
found** and opens the record with exactly that number, or the only one found. When several match, or
you typed a name, it opens nothing and highlights the first. Any other key, or more typing, takes the
Enter back.

## What it finds

- **Screens** come first. Type the start of any word in a screen's name ("prod" for
  Production) or a word it's known by ("grn" for Goods received). Short names work too:
  `po` opens Purchase orders, `so` or `order` opens Sales orders.
- **Actions**: the **New …** forms (New quote, New sales order, New item, New customer,
  New purchase order, New stock job, Adjust stock, New die…). "Add", "create" and "raise"
  work as "new". The form opens over the page you're on; on a customer's page a new quote,
  order or item starts for that customer. You only see the ones your roles allow.
- **Records** by number, name or reference: customers, sales orders, jobs, quotes, items,
  purchase orders, BOLs, invoices, suppliers, stock parts, contacts, goods received,
  supplier invoices, pallets (by the number on the load tag: it says where the pallet is), dies and
  printing plates, trips and collection trips, customer and supplier
  returns, samples, customer requests, quote requests, supplier quote requests and complaints. Type at least two characters, or one digit. `#300123` is read as 300123.
  Two characters find a code or number typed in full anywhere, but anything else only among
  the newest records of each kind; type a third to search them all. What a customer calls an
  item (its customer ref, "BOX32") finds the item, its quotes and the orders for it. A customer PO
  finds the order, whether it was given for the whole order or for one line. A trip is found by its
  number (`RT-12` or `12`), truck, driver, or a customer, BOL or order on it; a return by its number,
  customer, BOL or credit note. A size is
  found in decimals or fractions: `21.375 x 38` and `21 3/8 x 38` find the same. A phone number
  is found however it is written, as `(604) 555-0199` or `6045550199`; written with brackets, dashes
  or spaces, it is looked for only among customers, suppliers and contacts.
  A sales order shows the day it was ordered and, while something is left to ship, the day it is
  next due; a job shows its due date.
- **Help pages** come last: type what you want to do ("return goods to a supplier") and the page
  that says how opens beside your screen. **Help with this screen** (type "help") opens the pages
  about the screen you are on.
- **RL One** actions: Copy link to this page, Toggle sidebar (⌘B), Compact view on or
  off, Notification settings, Light / Dark / System theme, Sign out, and for admins Preview as a role. Type one in full ("logout") and it goes
  to the top.
- **Just for fun**: Throw confetti, Rain boxes, **Dancing Rolo** (about 20 seconds; Esc
  ends it early), and **Save**, which walks you through a long
  run of Save and Update buttons and then saves nothing. It doesn't touch any record; real
  saving happens on each screen's own Save button.

## Narrow it to one kind

Start with a kind's word and a space:

| Type | Finds only |
| --- | --- |
| `o 1042`, `so 1042`, `order 1042` | Sales orders |
| `j 2001`, `wo 2001`, `job 2001` | Jobs |
| `q 55`, `quote 55` | Quotes |
| `s 1001`, `spec …`, `item …` | Items |
| `po 70012` | Purchase orders |
| `inv 500100`, `invoice …` | Invoices and supplier invoices |
| `d …`, `dn …`, `bol …`, `despatch …` | BOLs |
| `grn …` | Goods received |
| `pallet 274` | A pallet |
| `c zzacme`, `customer zzacme` | Customers |
| `sup …`, `supplier …` | Suppliers |
| `part …` | Stock parts |
| `contact …` | Customer and supplier contacts |
| `trip 12`, `rt 12` | Trips and collection trips |
| `return …` | Customer and supplier returns |
| `sample …` | Samples |
| `request …` | Customer requests, quote requests and supplier quote requests |
| `complaint …` | Complaints |

A one-letter word only counts before a number, so "o ring" still searches for "o ring".

## Good to know

- Opened empty, the menu lists the screens and actions you use most and the records you opened
  last ([Recent and most used](recent-and-most-used.md)).
- It only finds what your roles let you open. Shop floor users don't find customers or
  contacts, for example.
- If record search fails, screens and actions still work: "Couldn't search records."

## Related

- [Recent and most used](recent-and-most-used.md)
- [Keyboard shortcuts](keyboard-shortcuts.md)
