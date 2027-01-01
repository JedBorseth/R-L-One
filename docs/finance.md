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
- **Create the first year** makes the first year, and asks for the **First open period**. It starts
  on the first one, so nothing closes. Choosing a later one closes those before it: the dialog names
  them, says what that stops and asks for the word CLOSE. `createAccountingYear` takes the number of
  periods the person agreed to (`closes`) and refuses when it would close another number. The first
  open period can't begin after today. Days before it count as closed, calendar or not.
- **Create next year** (UTLm009a) makes the year after the last one, shaped the same, starting
  the day after it ends, numbered one on (2627 -> 2728).
- **Edit** changes a year until one of its periods is closed. Years can't overlap, and their
  numbers follow their dates.

## Period end (SOPs010)

**Close <month>** closes the current period after asking, and the next period becomes current. It is
recorded with who closed it, how many invoices were still not posted, how many sales invoices dated up
to its last day were still pending and how many supplier invoices were not posted. The last period of a
year closes only once the next year's calendar exists. Closing does not wait for every invoice to
be posted: an unposted invoice keeps its period and is posted later. Closing before the period's last
day is allowed and warned about.

The Current period box lists what to finish before closing, each with a link: pending invoices, issued
ones not posted, supplier invoices not posted, and goods received and not invoiced at the period's last
day (the accrual). Reports > Unmatched receipts and supplier invoices lists those, and with them the
goods suppliers have billed that had not come by then, which the accrual leaves out. The counts are of everything dated up to that day, whatever period it was issued
into, so invoices older than the calendar are in them.

**Reopen <month>** (`reopenAccountingPeriod`, `periods.reopen`, Admin only) opens the most recently
closed period again, with a reason; repeating it opens earlier ones in order. The period that was
current waits as a future one. **Closed and reopened** on the page lists every close and reopen, who did
it and why. Reopening moves no document: one that went into a later period stays there.

### A closed period stays as it closed

Sales, tax and stock figures go by a document's date, so nothing may be dated in a closed period, leave
it, or change in it (`apps/server/src/finance/periods.ts`):

| What | In a closed period |
| --- | --- |
| Issue an invoice or credit note | A pending one dated there is issued dated today (or the first open day, if that is later), and its due date follows. The dialog says so first. A date typed there is refused |
| Raise a manual invoice, credit note or credit on account | A date there is refused |
| Amend an issued document | One dated there keeps its figures and its date: refused, credit it instead. Customer PO, notes, income accounts and line costs can still be corrected |
| Void an issued credit note dated there | Refused: bill the amount back on a manual invoice |
| Ship, change a BOL's date | A date there is refused, and so is moving a BOL out of there. Cancelling one (its invoice not issued) brings the goods back today |
| Customer returns, supplier returns, goods received, stock adjusted or used, stock takes | A date there is refused |
| Supplier's invoice or credit note | Keeps the supplier's own date, for the due date and their reference, and counts in the current period: `purchase_invoices.accounting_date` is its first open day. The form says so. One whose accounting date is already in a closed period can't change its lines, values or tax |

Refusals name the first day allowed. Today is always allowed, even when the period today is in was
closed early. A document dated before the close and posted after it is unaffected: posting changes no
figure.

Not built: the old system's 'Re-number Retained Items' and 'Clearing Periods' options. What they
did is not documented, and RL One has no retained-items ledger for them to act on.

## Periods on invoices (PCKe013)

An invoice or credit note gets its accounting period when it is issued: the open period its
date falls in. Dated after the last year made, or before there is a calendar, it gets none rather than
the current one, which would put January's sales in December. Creating the year then files every issued
or posted invoice dated in it, and with them any an earlier version put in an open period of the year
before. Amending an issued invoice's date works its period out again the same way. The invoice page
shows it.

Every form with an invoice, credit note or supplier bill date says so when its date has no period
(`NoPeriodNote`): "There is no accounting period for January 2027: create next year in Accounting
periods", or for one further on "Account years up to 2031 are needed: create them in Accounting
periods". It is a warning, not a refusal: goods still ship and are billed on 1 January.

**Create next year** names the year with its first and last day (`nextYear`) and asks first: a year
can't be deleted.

Marking invoices posted can be limited to the current period (the old system's 'Only Update Where
Period Matches'): the posting dialog has the tick, ticked to start with when every invoice in
the batch is in the current period. With it ticked the server refuses a batch holding any
invoice from another period, naming it, and posts nothing.

## Invoice export (PCKs013)

**Purchasing > Supplier invoices > Export CSV** downloads the lines of the supplier invoices the
filters match (`exportPurchaseInvoiceLines`), for accounting to key or import, with the job or PO a
charge is for, and the invoice's tax and total. Credit notes count below zero. It marks nothing posted, and
notes the invoices as given to accounting when that is ticked ([Corrected since
export](#corrected-since-export)).

**Finance > Invoice export** downloads a CSV file of issued and posted invoices and credit
notes, one row per invoice line with the invoice's values, by invoice date or posting date
(posting date: only posted ones). Pending and void invoices are never in it. Posting a batch
also downloads the file for that batch (the tick in the posting dialog), which is the export
the old system's posting made (`OPT=sage`).

Columns: invoice no, type, status, invoice date, payment terms and due date (as the invoice was
issued; blank on credit notes), posting date, posting reference, period,
customer code and name, currency, exchange rate, BOL, the invoice a credit note credits,
whether it is on account and the old invoice number typed on it, narrative, line, order no, customer PO (the line's, else the invoice's), product, description,
whether it is a charge or takes tax only, the income account and its name, quantity, price, per, goods value, tax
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
  with no tax code, no exchange rate, a total its
  lines don't add up to, or **Changed since export**: changed after accounting was given it, with both
  dates ([Corrected since export](#corrected-since-export)). One amended before any file had it isn't
  listed, as every file has it as it is.

## Sales tax

**Finance > Sales tax** (`getSalesTaxSummary`, needs `prices.view`) gives the figures for the GST and
PST returns: the tax charged on issued and posted invoices dated from one day to another, less credit
notes, all in C$. The invoice export repeats an invoice's taxes on each of its lines, so adding its
tax columns up counts an invoice of three lines three times; this counts each invoice once.

- A code of two taxes (GST + PST) is split as the printed invoice splits it (`taxBreakdown`). A
  credit of one tax alone counts against that tax.
- A foreign-currency invoice counts at its own exchange rate, rounded to the cent for each tax code
  on it. One with no rate is named and left out.
- Pending invoices dated in the period are counted in a warning, not in the figures.
- **Tax paid to suppliers** is below it for staff with `costs.view`: the tax on the supplier invoices
  dated in the period, less their credit notes, split the same way, at the rate of the PO an invoice
  bills or the Bank of Canada's. It says how many have no tax recorded. Which of it can be claimed back
  is accounting's to say, and bills keyed only in the accounting system are not in it.

### Corrected since export

Accounting keys what it is given into QuickBooks, so a document changed afterwards is wrong there.
`invoices.exported_at` says when accounting was first given it: by a file from **Finance > Invoice
export** (the tick **Note these as given to accounting**, for staff with `invoices.issue`), or by
being posted. An issued document amended after that, or one voided after it, is
`changedSinceExport`: the register lists them under **Corrected since export**, the invoice says so,
and posting one warns. Another export leaves it on the list; it comes off with **Corrected in
QuickBooks** or by being posted.

Supplier invoices work the same way (`purchase_invoices.exported_at`), except that an entered one may
still change freely: what accounting keys (number, date, currency, tax, and each line's account and value)
is kept as a fingerprint when it is given (`supplier_invoice_fingerprint`), and an invoice whose own
no longer matches has **changed since export**. A note or an internal ref doesn't count. Their list
filters by it, and **Corrected in QuickBooks** clears it.

**Files given to accounting** on the same page (`listAccountingExports`, needs `invoices.issue`) keeps
every such file and every batch marked posted, sales and supplier invoices, with who made it, how many
documents it had, and which have changed or been removed since. `accounting_exports` and
`accounting_export_documents` hold them, from the day they were built.

The export notes the documents first and reads their lines after, so a change made in between is in
the file or on the list. Documents posted before this was built count as given on the day they were
posted; ones only exported before it have no mark.

### Void numbers

**Finance > Invoice export > Void numbers** lists every void invoice and credit note number by
invoice date (`listVoidInvoices`), with its amount, why, who voided it and when, and exports it.
The reason, who and when are kept on the invoice (`void_reason`, `voided_by`, `voided_at`); for
those voided before the columns existed they were filled in from the narrative and the history,
where these had them.

## Credit on account

**New credit on account** (Invoices; `createCreditOnAccount`, `invoices.credit`) raises a credit
note with no invoice behind it: for an invoice of the old system, or goodwill. Its lines are typed,
each with a price, tax code and income account; the reason is required and the old invoice number
optional. It is marked **On account, not checked against an invoice** wherever it shows, and goes
through the same issue, post, amend, void and export steps. It moves no stock. An invoice that is
in RL One is still credited from the invoice, where the amount left is checked
([departures.md](departures.md), "Credit notes on account").

## Tax-only credits

**Raise credit note > Tax only** credits tax charged by mistake and leaves the goods billed: all
the tax, or one tax (PST and not GST), by line, up to what is left of it. The line keeps how its
tax splits (`invoice_lines.tax_split`), so the printed credit note, the invoice's tax summary and
the export file put it under the right tax. Goods credited later on that line take the tax that is
left in proportion, never more. Their credit note prints each tax on the goods it comes to at its rate
(`printedBases`), so the line multiplies out; the tax return still counts all the goods.

## Percentage credits

**Raise credit note > Percentage** credits a share of what each line billed (an allowance). The value
is worked out from the line's goods value, to the cent, with its tax, up to what credit notes left of
it. It is stored as a price credit, so the goods stay billed and their quantity can still be credited.

## Goods back

A credit note that credits a quantity of a part says what became of the goods (`invoices.goods_back`):
not returned, restocked (on new pallets, at what they cost when they left) or scrapped (no stock moves).
No more comes back of a BOL's line than it shipped, returns and credit notes together (`goodsOnCredit`). A credit
note raised from a customer return, or linked to one, reads `on_return`: the return says so line by
line and moved the stock. Goods billed ahead never went with the invoice, so nothing is asked.

## Deposits

**New deposit** on an open order (`createDeposit`, `invoicing.edit`) raises a manual invoice of one
line, `invoices.deposit_order_no` naming the order that takes it off. Every invoice raised for the
order after that, by a BOL or by hand, bills what it bills and gets a line for each deposit with
something left (`invoice_lines.deposit_invoice_id`, less than nothing, with its share of the deposit's
tax), oldest first, never below zero. The lines are worked out again whenever a pending invoice
changes, and go with an invoice that is voided, so what is left is always the deposit less what live
invoices took off and credit notes gave back (`shared/DepositValue.ts`). **Move** carries the rest to
another open order of the customer. The export file has the deposit's invoice and each deduction as
lines of their own, on the deposit's income account, so that account comes back to nothing. That
is the account set for **Deposits** under **What goes to each account**: a deposit is owed to the
customer until the goods ship, so accounting should point it at their customer deposits (liability)
account. Blank, it is the default account.

## Billed, not shipped

Goods billed ahead on an order line that has closed or been cancelled since, and deposits left on an
order that is no longer open, are billed for nothing. `listBilledNotShipped` lists them for the
**Invoices** page and the order, and the accounts dashboard counts them. It is worked out from the
records as they stand, so a credit note or a line opened again takes a row off, and nothing else does.
RL One credits nothing by itself.

## Marking an invoice sent

**Mark sent** (`markInvoicesSent`, `invoices.issue`) records that an issued invoice or credit note went
to its customer: when, who, how, to whom, and whether the signed BOL went with it (`invoice_sends`, a
row each time). Emailing an invoice from RL One
([email.md](email.md)) writes the same row once the email has gone. **Not sent** in the register lists what was issued and neither emailed nor marked. Invoices imported from the
old system are left out of it.

## Replaced invoices

**Replaced by** on a credit note (`setCreditReplacement`, `invoices.credit`) names the invoice raised in
place of the one it credits (`invoices.replacement_invoice_id`). Each shows the other. No amount changes.
An invoice of another customer needs **The wrong customer was billed** ticked (`otherCustomer`).

**Bill another customer** on the credit note starts a manual invoice with the lines it credits, for the
customer picked, and names it as the replacement once it is created.

## Undoing a posting

**Undo posting** on a posted invoice, credit note or supplier invoice (`invoices.issue`, as
posting) puts back one marked posted by mistake, with a reason: it waits for posting again, can be
amended, and loses its posting date and reference. The undoing is listed under **Amendments**; a
supplier invoice shows it with its dates. Nothing is sent to QuickBooks, so whatever was keyed
there has to be put right there. A document exported before stays noted as given to accounting. One
whose period has closed keeps its period.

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
  whatever its flute; items with no style (bought-in goods); pallets; an order's charges; freight;
  deposits (the line that takes one off goes to the account the deposit went to).
  Where none is set, or the one set has been retired, it takes the default. A credit note line takes the account of the line it credits.
  Lines raised before any account existed have none.
- The account can be changed while the invoice is pending (**Edit**) and, until it is posted,
  by **Amend**, which records the change like any other amendment.

The same two tables give each style, and board, rolls and other supplies, a **stock account** and a
**cost of sales account**, free text as expense accounts are. Inventory value totals stock by the first;
the second is for accounting to read. An item whose own account is not its style's is marked.

An order's charges (plates, dies, freight on a sales order) can each be a charge item, which fills
its description and price; the description stays free text. The one-time charges a quote puts on an
order are the charge items that say so: **One-time charges of a quote** on a charge item takes the plates,
die, tooling, set-up, freight or anything else (`quoteCharges`; one item for each kind). A kind no item
takes, or whose item names no account, goes to the account set for an order's charges.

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
- **Goods returned after they were billed** ask for a credit note at what they were billed
  ([departures.md](departures.md), "Returning goods a supplier has billed").

## Stock adjustments

**Stock adjustments by asset account** on Stock > Inventory value (`stockAdjustmentTotals`, needs
`costs.view`) adds up what adjustments, stocktakes, warehouse use and trim put on and took off stock
between two dates, by each part's stock account and by cause, at the unit cost the movement was kept
at: the figures for the period-end journal. It goes by the date an adjustment is for, not the day it was
keyed. Movements of stock at no cost are counted beside it, as they add nothing.

## Sales by rep

`salesByRep` (Reports > Sales by rep, `periods.close`) adds up the invoices and credit notes dated in
a range, issued or posted, by `invoices.rep_code`: the customer's rep when the invoice was issued, or
the credited invoice's rep on a credit note. Goods before tax, less the charges that earn no
commission, is the commission base; a rep with a `commissionPct` on their code gets a commission
figure. An item is never left out, and a BOL's freight and pallets always are. A charge that is a charge
item goes by the item's **Earns no commission** (`invoice_lines.charge_type`), whatever its words say;
one with no item is left out when its description has one of the words in
`system_parameters.commission_excluded_words` (Setup > Document numbers, `setCommissionSettings`). Each
line left out names its rule. [departures.md](departures.md), "Sales by rep and the commission base", says
why.

## Amending issued invoices (PCKs025, SOPe002)

A pending invoice is edited freely ("Edit", `updatePendingInvoice`). The quantity of goods shipped on a
BOL can only go down, for goods that didn't arrive, and asks why: the change is kept in
`invoice_amendments`, and the BOL, the order and stock keep theirs. Once issued and until it
is posted, **Amend** on the invoice changes, as the old system's Maintain Printed/Updated
Invoices does: the customer PO, notes and invoice date, and each line's price, per, tax code,
cost, PO and income account, and also its quantity, which the old system only shows. A reason is required.
Goods, tax and totals are worked out again when the money changes, each tax on the total
it is charged on ([departures.md](departures.md), "Tax on the invoice's total"), and every value that changed is kept with the old
and new value, the reason, who and when; the invoice page lists them under **Amendments**. It
needs the `invoices.amend` permission (Accounts, Manager, Admin).

- The invoice keeps the account's address, terms and tax number from the day it was issued.
  **Use the customer's address, terms and tax number as they are now** takes them again
  (`accountDetails`; [departures.md](departures.md), "An issued invoice keeps the account's
  details").
- A posted invoice is corrected by a credit note, unless it was marked posted by mistake
  ("Undoing a posting").
- An issued credit note is amended or voided (`voidInvoice`) the same way, until it is posted. Its
  lines stay within what their invoice lines have left to credit and keep the invoice's unit and
  tax code; a line that restocked goods keeps its quantity. Voiding one is kept in
  `invoice_amendments` too (`status`, issued to void). A posted one stands: bill it back on a
  manual invoice.
- "Posted" is the only thing that stops a correction. One exported while issued and corrected since
  is listed under "Corrected since export".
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
