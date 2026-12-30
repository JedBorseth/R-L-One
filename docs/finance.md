# Finance routines

How RL One does the old system's finance special routines: the accounting calendar and period
end, the invoice export file, the sales tax summary, income accounts and charge items, amending issued invoices and
credit-check overrides. The RPCs
are `FinanceRpcs` ([api-phase-1.md](api-phase-1.md)); the screens are under **Finance** in the
sidebar.

## Accounting calendar (UTLm009, UTLm009a)

An account year is numbered as the old system numbers it: 2627 is the year 2026-27. It has up to
13 periods, either of whole weeks (4-4-5, or 13 periods of 4, as the old system's calendar) or
twelve calendar months beginning on the 1st of a month. The old system's 'Calendar Year/Week
Number For Week 1' is kept for a weeks year and shown, nothing more.

- **Finance > Accounting periods** lists the years and their periods with each one's state:
  closed, current or future, who closed it and when, how many invoices issued in it are not
  posted yet, and how many supplier invoices dated in it are not.
- **Create the first year** makes the first year. It sets the current period: the one today
  falls in (the first period if the year has not started, the last if it has ended).
- **Create next year** (UTLm009a) makes the year after the last one, shaped the same, starting
  the day after it ends, numbered one on (2627 -> 2728).
- **Edit** changes a year until one of its periods is closed. Years can't overlap, and their
  numbers follow their dates.

## Period end (SOPs010)

**Close period** closes the current period after 'Are You Sure You Wish To Close The Current
Period?', and the next period becomes current. It cannot be undone, and it is recorded with
who closed it, how many invoices in it were still not posted, how many sales invoices dated up to
its last day were still pending and how many supplier invoices were not posted. The last period of a year
closes only once the next year's calendar exists. Closing does not wait for every invoice to
be posted: an unposted invoice keeps its period and is posted later.

A **pending** invoice is different: issued after the close, it goes into the next period, whatever
its date. So the dialog warns first when there are any. The Current period box lists what to finish
before closing, each with a link: pending invoices, issued ones not posted, supplier invoices not
posted, and goods received and not invoiced at the period's last day (the accrual).

A supplier invoice keeps no period of its own: its date says which it is in. So once a period is
closed, no supplier invoice or credit note can be entered with a date in it or moved into it
(`requireOpenPeriod`): the message gives the first date allowed. One entered before the period closed
can still be corrected and marked posted.

Not built: the old system's 'Re-number Retained Items' and 'Clearing Periods' options. What they
did is not documented, and RL One has no retained-items ledger for them to act on.

## Periods on invoices (PCKe013)

An invoice or credit note gets its accounting period when it is issued: the open period its
date falls in, or the current period when its date is in a closed period (or after the last
year made). Before there is a calendar, invoices get none. Amending an issued invoice's date
works its period out again the same way. The invoice page shows it.

Marking invoices posted can be limited to the current period (the old system's 'Only Update Where
Period Matches'): the posting dialog has the tick, ticked to start with when every invoice in
the batch is in the current period. With it ticked the server refuses a batch holding any
invoice from another period, naming it, and posts nothing.

## Invoice export (PCKs013)

**Purchasing > Supplier invoices > Export CSV** downloads the lines of the supplier invoices the
filters match (`exportPurchaseInvoiceLines`), for accounting to key or import, with the job or PO a
charge is for, and the invoice's tax and total. Credit notes count below zero. It marks nothing posted.

**Finance > Invoice export** downloads a CSV file of issued and posted invoices and credit
notes, one row per invoice line with the invoice's values, by invoice date or posting date
(posting date: only posted ones). Pending and void invoices are never in it. Posting a batch
also downloads the file for that batch (the tick in the posting dialog), which is the export
the old system's posting made (`OPT=sage`).

Columns: invoice no, type, status, invoice date, payment terms and due date (as the invoice was
issued; blank on credit notes), posting date, posting reference, period,
customer code and name, currency, exchange rate, BOL, the invoice a credit note credits,
narrative, line, order no, customer PO (the line's, else the invoice's), product, description,
whether it is a charge, the income account and its name, quantity, price, per, goods value, tax
code, tax rate, tax value, cost price, and the invoice's goods, tax, each tax on its own (GST, PST
and so on) and total. Credit notes count negative (quantity and money), so the file adds up.
Prices and money are blank for staff without `prices.view`, costs without
`costs.view`.

It is a plain file. RL One now connects to QuickBooks Online (Setup > QuickBooks,
[quickbooks.md](quickbooks.md)), but what it should send over that link is still open
(go-live questionnaire A3, A4).

## Control totals

What a file comes to, to check against QuickBooks once it is keyed: **Control totals** on Finance >
Invoice export (`getPostingTotals`, the same dates; needs `prices.view`) and on Supplier invoices
(`getSupplierPostingTotals`, the same filters). Both add up the very lines the file has
(`finance/postingTotals.ts`), so the two can't disagree.

- For each currency: how many invoices and credit notes, before tax, tax and total. Money is never
  added across currencies.
- The same by day, by account and by tax code. A document counts once in each, however many lines it
  has there. A supplier invoice's tax is on the invoice, not its lines, so by account shows none.
- **Look at these before keying**: documents with a line on no account, a line or a supplier invoice
  with no tax code, no exchange rate, a total its lines don't add up to, or an amendment since it was
  issued (a file made before then has its old values; RL One keeps no record of files made).

## Sales tax

**Finance > Sales tax** (`getSalesTaxSummary`, needs `prices.view`) gives the figures for the GST and
PST returns: the tax charged on issued and posted invoices dated from one day to another, less credit
notes, all in C$. The invoice export repeats an invoice's taxes on each of its lines, so adding its
tax columns up counts an invoice of three lines three times; this counts each invoice once.

- A code of two taxes (GST + PST) is split as the printed invoice splits it (`taxBreakdown`).
- A foreign-currency invoice counts at its own exchange rate, rounded to the cent for each tax code
  on it. One with no rate is named and left out.
- Pending invoices dated in the period are counted in a warning, not in the figures.
- **Tax paid to suppliers** is below it for staff with `costs.view`: the tax on the supplier invoices
  dated in the period, less their credit notes, split the same way, at the rate of the PO an invoice
  bills or the Bank of Canada's. It says how many have no tax recorded. Which of it can be claimed back
  is accounting's to say, and bills keyed only in the accounting system are not in it.

## Income accounts and charge items

Every invoice line is charged to an **income account**: the account accounting keys it to in
QuickBooks. RL One does not post to QuickBooks yet ([quickbooks.md](quickbooks.md)), so the
account is for accounting to read: on the invoice page and sheet, and in the export file. It
never prints on the customer's invoice.

- **Income accounts** are a code table on **Setup > Codes** (`income_account`): the code is the
  account's number or name as QuickBooks has it, the description what it is. One active account
  is the **default** (the first one added becomes it; ticking another moves it). Accounting adds
  the real accounts; RL One ships none.
- **Charge items** are the **Charge items** table on Setup > Codes (`charge_type`), like
  QuickBooks' and Sage's service items: an admin fee, a tariff charge, freight. Each can name an
  income account, a usual price and unit, and a tax code. On a **manual invoice** the line's
  picker offers the charge items above the customer's parts and the stock items; picking one
  fills the line's description, price, unit, tax code and account, all still editable.
- Staff with `invoicing.edit` (Accounts) may add, change and retire both tables, as well as
  staff with `setup.edit`; the other code tables stay with setup.
- Which account a line gets: on a manual invoice, the one chosen on the line (the charge
  item's to start with). Any other line takes the item's own account (**Items with their own
  accounts**, `item_accounts`), or the charge item's when it bills an order's charge that is one. Then
  the account set for what it bills under **What goes
  to each account** (Setup > Codes > Income accounts, `income_account_rules`): the item's style,
  whatever its flute; items with no style (bought-in goods); pallets; an order's charges; freight.
  Where none is set, or the one set has been retired, it takes the default. A credit note line takes the account of the line it credits.
  Lines raised before any account existed have none.
- The account can be changed while the invoice is pending (**Edit**) and, until it is posted,
  by **Amend**, which records the change like any other amendment.

The same two tables give each style, and board, rolls and other supplies, a **stock account** and a
**cost of sales account**, free text as expense accounts are. Inventory value totals stock by the first;
the second is for accounting to read. An item whose own account is not its style's is marked.

An order's charges (plates, dies, freight on a sales order) can each be a charge item, which fills
its description and price; the description stays free text. The one-time charges a quote puts on an
order name no charge item, so they go to the account set for an order's charges.

## Supplier invoices

**Purchasing > Supplier invoices** matches a supplier's bill to the goods received
(`PurchaseInvoiceRpcs`). What accounting reads from it:

- **Expense account** on every line, free text as accounting keys it (the ledger is in QuickBooks).
  A receipt's line starts with the PO line's account, else the supplier's **Default nominal code**.
  A charge starts with the account of the **supplier charge** picked: a code table on Setup > Codes
  (`supplier_charge`: freight, tariff, setup) that Accounts may edit.
- **Due date** from the supplier's **Payment terms** ("Net 30") unless typed. The list filters by
  **Due by** a day, soonest first, with the total by currency.
- **Edit** corrects an entered invoice's number, dates, internal ref, notes and accounts, with either
  `purchasing.edit` or `invoicing.edit`; History keeps what they were. It never changes what was
  matched. A posted invoice does not change.
- **Mark posted** takes several at once from the list, with one reference and a file of their lines.

- **Accounts and Purchasing both match** them ([departures.md](departures.md), "Supplier invoices are
  matched in RL One").
- **Tax** is recorded on the invoice, an amount for each tax code, as the supplier printed it. It starts
  at the supplier's tax code. The list shows before tax, tax and total.
- **Record credit note** keys a supplier's credit note: on its own, or against an invoice, clearing the
  follow-ups that asked for it. It counts below zero everywhere.
- **Charges**: those on the supplier's purchase orders wait to be billed and are added with one press.
  Any other can name a PO (duty, a broker's fee) or a job, whose cost it goes on
  ([departures.md](departures.md), "Landed cost").

## Sales by rep

`salesByRep` (Reports > Sales by rep, `invoices.issue`) adds up the invoices and credit notes dated in
a range, issued or posted, by `invoices.rep_code`: the customer's rep when the invoice was issued, or
the credited invoice's rep on a credit note. Goods before tax, less the charges that earn no
commission, is the commission base; a rep with a `commissionPct` on their code gets a commission
figure. A line is left out when it is a BOL's freight line, or is not an item and its description has
one of the words in `system_parameters.commission_excluded_words` (Setup > Document numbers,
`setCommissionSettings`). [departures.md](departures.md), "Sales by rep and the commission base", says
why.

## Amending issued invoices (PCKs025, SOPe002)

A pending invoice is edited freely ("Edit", `updatePendingInvoice`). Once issued and until it
is posted, **Amend** on the invoice changes, as the old system's Maintain Printed/Updated
Invoices does: the customer PO, notes and invoice date, and each line's price, per, tax code,
cost, PO and income account, and also its quantity, which the old system only shows. A reason is required.
Goods, tax and totals are worked out again, and every value that changed is kept with the old
and new value, the reason, who and when; the invoice page lists them under **Amendments**. It
needs the `invoices.amend` permission (Accounts, Manager, Admin).

- The invoice keeps the account's address, terms and tax number from the day it was issued.
  **Use the customer's address, terms and tax number as they are now** takes them again
  (`accountDetails`; [departures.md](departures.md), "An issued invoice keeps the account's
  details").
- A posted invoice is corrected by a credit note.
- An issued credit note is amended or voided (`voidInvoice`) the same way, until it is posted. Its
  lines stay within what their invoice lines have left to credit and keep the invoice's unit and
  tax code; a line that restocked goods keeps its quantity. Voiding one is kept in
  `invoice_amendments` too (`status`, issued to void). A posted one stands: bill it back on a
  manual invoice.
- "Posted" is the only thing that stops a correction. The CSV export and QuickBooks leave no mark
  on a document, so one exported while issued and corrected since has to be exported again.
- A new quantity changes what is billed only: the BOL, the order, stock and the pallets a manual
  invoice issued stay as they are. Goods that came back are recorded as a return.
- A line a credit note has credited keeps its quantity, price, per and tax code.
- A manual invoice line that bills an order line ahead of despatch keeps its quantity: the
  order counts it as invoiced and despatches use it up. Credit it, or invoice more on another
  manual invoice ([departures.md](departures.md), "Manual invoices from an
  open order").
- The customer already has the issued copy: amend, then send them the new one.

This also lets accounting correct an issued invoice's customer PO (SOPe002 `CustOrder`), which
the owner had not decided on; it is permission-gated and recorded like any other amendment.

## Credit-check overrides (PCKs017)

Order entry and despatch refuse an account on stop. **Finance > Credit overrides** lets a user
with `credit.override` (Accounts, Manager, Admin) add an override for a customer, for one order
or one despatch, with a reason. The next order (and the lines later added to that order) or
the next despatch for that customer uses it up; the list keeps who gave it, why, when, and the
order or BOL it let through. An unused override can be cancelled and stays listed as
cancelled. One unused override of each kind per customer at a time. Order entry and the
despatch dialog say when an override lets the account through. The Shipping screen does not look
at overrides yet: an on-stop account's lines can't be ticked there, so ship them with the Ship
button on Trips or the Delivery schedule.

Checking a balance against the credit limit waits on accounting's balances (go-live
questionnaire A15); only the keyed 'on stop' status is checked.
