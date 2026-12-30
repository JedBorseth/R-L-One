---
title: Sales by rep and commission
summary: What each rep sold on issued invoices between two dates, credit notes taken off, the commission base without tooling, plates, freight, pallets and tax, and their commission.
screens: ["/reports/sales-by-rep"]
roles: [accounts, manager, admin]
---

# Sales by rep and commission

What each rep sold on the invoices issued between two dates, and the part of it their commission is
worked out on.

## Where

Reports → **Sales by rep**. Needs `periods.close` (Accounts, Manager, Admin). Sales, the order
desk and other staff can't open it or see the percentages.

## Steps

1. Set **Invoiced from** and **Invoiced to**. They start at the first of this month to today.
2. Read each rep's row in the first table.
3. Click a rep's name to see only their invoices in the second table. **Show every rep's invoices**
   goes back.
4. Check **What was left out** on the invoices. Each line says which rule left it out, in brackets:
   `charge item DIE`, `word "die"`, `BOL freight` or `BOL pallets`.
5. Each table has its own **Download CSV** and **Print**.

## The columns

- **Sales before tax**: goods and charges on issued and posted invoices, less credit notes.
- **Left out**: the tooling, plates, freight and pallets in it, which earn no commission.
- **Commission base**: Sales before tax less Left out.
- **Commission %** and **Commission**: the base at the rep's percentage. They show only when a rep in
  the report has a percentage, and stay blank for a rep without one.

## Set a rep's percentage

Setup → Codes → **Reps**, edit the rep and fill in **Commission %**. Leave it blank for no
commission figure. Admin and Manager can change it.

## Choose which charges earn no commission

- **A charge that is a charge item**: Setup → Codes → **Charge items**, edit it and tick **Earns no
  commission**. The item decides, whatever the line's description says.
- **A charge with no charge item**: Setup → **Document numbers**, the **Commission** section. It is left
  out when its description has one of the words in **Charges that earn no commission**, or its plural.
  Separate the words with commas and click **Save words**. Admin and Manager can change it.


- A BOL's own freight and pallets are always left out.
- An item is never left out, whatever it is called.
- Any other charge, such as a rush charge, counts.

## Good to know

- An invoice counts for the rep the customer had on the day it was issued. Moving the customer to
  another rep changes only later invoices. The rep shows under **Details** on
  [the invoice's page](invoice-page.md).
- Invoices issued before RL One kept the rep count for the rep the customer had when that started.
- A credit note comes off the rep of the invoice it credits, on the credit note's date.
- **No rep** is the invoices of customers with no rep.
- Everything is in Canadian dollars, a US$ invoice at its own rate.
- A new percentage, or a change to the words or to a charge item's tick, changes past dates too. Download the CSV if you need to
  keep what was paid.
- Manual invoices raised before 30 December 2026 didn't keep which charge item a line was, so those
  lines go by their words.
- Pending and void invoices are not counted.

## Coming from the old system

Takes the place of Valuation By Rep (`PCKp051`), without its cost and margin.

## Related

- [Raise a credit note](raise-a-credit-note.md)
- [Invoice export](invoice-export.md)
