---
title: Match a supplier invoice
summary: Allocate a supplier's invoice to the goods received it bills, or to more than came, with its charges, duty, tax and due date, record a supplier's credit note, check control totals, and mark one or several posted.
screens: ["/supplier-invoices", "/supplier-invoices/new", "/supplier-invoices/$id"]
roles: [purchasing, accounts, manager, admin]
---

# Match a supplier invoice

When a supplier's invoice arrives, match it to the receipts it bills. What is received and not
yet matched is the goods-received-not-invoiced accrual. Nothing is sent to QuickBooks from here: **Export CSV** gives accounting a file.

## Where

Purchasing → **Supplier invoices** (needs `costs.view`). **Allocate invoice** needs
`purchasing.edit` or `invoicing.edit` too (Order desk, Purchasing, Accounts, Manager, Admin), and so
do **Record credit note**, **Edit** and **Clear**. **Mark posted** needs `invoices.issue` (Order
desk, Accounts, Manager, Admin).

## Steps

1. Click **Allocate invoice**.
2. Pick the **Supplier** (search by name or code), and enter the **Supplier invoice no.** and
   **Invoice date** (today to start with), and optionally an **Internal ref**. The **Due date**
   fills in from the supplier's payment terms; type another, or clear it for none.
3. **Receipts not yet invoiced** lists the supplier's receipt lines with something still to
   match (**To match**, **PO price**, **PO value**); board shows its sheet in inches and its price per
   MSF, and one marked **Not what was ordered** came as another size or grade. A long list has
   **Find a receipt** (a GRN, PO, delivery note, item or size). Tick each receipt the invoice bills.
4. To bill only part of one, type a **Quantity** (a split). Where the supplier charged a
   different amount, type the **Invoiced value**; the **Variance** shows.
5. **Expense account** on each ticked receipt is what accounting keys the line to. It starts with
   the PO line's nominal, else the supplier's default nominal; change it if this one differs.
6. Under **Charges**, **Add charge** for delivery or anything else with no receipt behind it.
   Pick the **Type of charge** (freight, a tariff, a setup) to fill the description and expense
   account, or type them, then the value. Amounts can have a thousands comma, like 1,250.50.
   - Charges already on the supplier's POs (a tariff, freight, ink) are listed first: press **On this
     invoice** to bill one. A different amount counts as a variance.
   - **For PO** or **For job** says what a charge is for, and puts it in that job's cost, or shares it
     between the PO's jobs. When every receipt ticked is on one PO, a new charge starts on it.
7. **Tax**: the supplier's tax code to start with, at its rate on the goods and charges. Type the
   amount if the bill says otherwise, or **Add tax** for a second code. When the supplier still has a code that
   is no longer used or has no rate, nothing is filled in and a note says so: choose the tax on the bill, or
   remove the line if there is none, and correct **Purchase tax code** on the supplier.
8. Check **Allocate**: Goods, Charges, **Before tax**, **Tax**, **Invoice total** and **Variance
   from PO prices**. If there is a variance, tick **Accept the difference from the PO prices**.
9. Click **Allocate invoice**.

## Billed for more than came

Enter what the bill says, so it can be paid or queried, and RL One keeps the extra apart:

1. On the receipt, type the **Quantity** on the invoice. Under it shows how many more that is than came.
2. For goods of which nothing has come yet, use **Billed before it came**: **Bill goods still to come**
   lists the supplier's PO lines still to come. Tick the line, and type the quantity and value billed.
3. **Billed and not received** in the **Allocate** box says how much that is. Tick **Yes, the supplier
   billed goods that have not come**, then **Allocate invoice**.

A [follow-up](supplier-follow-ups.md) asks the supplier for a credit. If the goods come later they are
on this invoice already: they aren't asked for again, and the follow-up goes by itself. If the supplier
credits them instead, record its credit note as below. Until then they are in **Invoiced, not received**
in [Purchasing reports](purchasing-reports.md).

## Duty and a broker's bill

Enter the broker or carrier as a supplier. Click **Allocate invoice**, pick them, tick no receipts, and
**Add charge** for the duty and the fee, each **For PO** with the number of the PO the goods came in
on. The jobs that PO bought for share it by value, and
[Landed costs](purchasing-reports.md) shows what the goods came to.

## Record a supplier's credit note

1. On **Supplier invoices** click **Record credit note**, or open the invoice it corrects and click it
   there.
2. Enter the **Credit note no.** and date as the supplier printed them.
3. **Waiting for credit from …** lists goods sent back, damaged, over-delivered or billed and not received that the supplier
   owes a credit for: press **Credited** on each one this note covers. For goods
   [returned after they were billed](return-goods-to-supplier.md) the amount fills in with what they were
   billed at. Saving clears it from [Supplier follow-ups](supplier-follow-ups.md).
4. Under **What is credited** give each line a description and an amount **above 0**, and its expense
   account. **For PO** or **For job** says what it was for.
5. Check **Tax credited** and the total, then **Record credit note**.

A credit note counts below zero in every total and file. It doesn't move stock:
[return the goods](return-goods-to-supplier.md) from their receipt.

## The invoice's page

Shows the supplier, dates and references, and each line: **GRN**, **Received**, **PO / line**,
**Advice no.**, **Part**, **Quantity**, **PO value**, **Invoiced**, **Variance**, **Expense account**. Money in
another currency says so, with its Canadian figure ("$40.00 USD ($55.20 CAD)"). Beside them: **Before tax**, each **Tax** and the **Total**
to pay; a credit note also names the invoice it corrects.

A note at the top counts the lines with no **Expense account**: accounting can't key those. Click **Edit** to
add it.

- **Clear** takes a receipt or charge off the invoice; the receipt goes back on the list
  waiting for an invoice. Clearing the last line removes the invoice.
- **Edit** corrects the supplier's number, the dates, the internal ref, the notes, the tax and each
  line's expense account while the invoice is entered. **History** keeps what they were. To change a
  receipt or a charge's value, **Clear** the line and allocate it again.
- **Mark posted** once accounting has keyed it, with an optional **Accounting reference**. A
  posted invoice no longer changes.
- **Undo posting**, on a posted one, takes it back if it was marked by mistake: type the
  **Reason** and confirm. It is entered again and can change. **Posting undone** then shows who did
  it, when and why. Nothing changes in QuickBooks. Needs `invoices.issue`.
- **Documents** keeps the supplier's own invoice (a PDF or a scan), **Comments** what is said about
  it and **History** who changed it ([A record's tabs](../general/record-tabs.md)).

## The list

To open one invoice, press ⌘K and type its number, your internal ref or a PO it bills (needs
`costs.view`). Filter by **Supplier**, **Invoice no.**, **Type** (invoices or credit notes),
**Status** (entered or posted), **Dated from / to** and **Due by**. The line under the filters says how many match and what they come to, in each
currency. Columns: **Invoice no.**, **Supplier**, **Date**, **Due**, **Internal ref**, **POs**,
**Lines**, **Before tax**, **Tax**, **Total**, **Variance**, **Status**.

**What is due:** set **Due by** to a day. The list shows what is due by then, soonest first, with the
total, and says how many have no due date. RL One doesn't know what has been paid.

**Several at once:** tick entered invoices (the box in the heading ticks all that are loaded), then
**Mark posted** in the bar at the bottom. They share one **Accounting reference**, and it can
download the CSV of just those. If one of them can't be posted, none is.

**Control totals** says what the invoices the filters match come to: how many, before tax, tax and total
for each currency, then by day, expense account and tax code. Check them against QuickBooks after
keying. **Look at these before keying** lists invoices with a line on no account, no tax recorded, no
exchange rate, that don't add up, or **Changed since export**.

**Export CSV** downloads every line of the invoices the filters match, for accounting to key or
import into QuickBooks: invoice number and dates, supplier, currency and exchange rate, GRN, PO
and line, job, product, expense account, quantity, PO value, invoiced value, and the invoice's tax and
total to pay. Delivery and other charges are rows with **Charge** Y; a credit note's amounts are below
zero. To hand over only what is new, filter **Status** to entered,
export, then tick them and **Mark posted** once they are keyed.

**Note these as given to accounting** shows when you click **Export CSV** if you have `invoices.issue`.
Leave it ticked when the file is for QuickBooks, and untick it for a file only you will read.

**Changed since export:** tick it in the filters to list invoices whose number, date, tax, accounts or
values changed after accounting was given them, by a file or by being marked posted. Correct each one in
QuickBooks, then click **Corrected in QuickBooks** on its page. Exporting it again doesn't take it off.
[Files given to accounting](../despatch-finance/invoice-export.md) lists every file and what changed since.

## Good to know

- An invoice or credit note dated in a [closed
  month](../despatch-finance/close-a-period.md#after-it-is-closed) can still be entered. It keeps the
  supplier's own date, which its due date goes by, and counts from the first day of the current period:
  the form says so, and its page shows **Counted on**. One already counted in a closed month keeps its
  lines and tax: enter the difference as a supplier credit or another invoice.
- Allocating more lines to an entered invoice with the same number adds them to it. Case and
  spaces in the number don't matter ("inv-77" is INV-77). Once you stop typing in the **Supplier
  invoice no.** box, the page says if that invoice is already entered, so a re-keyed invoice is caught.
- A charge the invoice already has (same description and value) is refused: it was entered
  before.
- A **Quantity** left blank bills all of the receipt; one that is 0, negative or not a number is
  refused, never taken as all of it.
- Leaving the page with something typed or ticked asks **Leave without saving?** first.
- Two people matching the same receipt at the same moment can't both bill it: the second is
  told it is already on a supplier invoice.
- The PO order book shows each line's invoices and "Inv comp" from this matching.
- A receipt on an invoice can't be cancelled until it is cleared from it.
- Every difference and charge, by supplier, PO or job: **Supplier price differences** in
  [Purchasing reports](purchasing-reports.md).
- What is still waiting, received or invoiced: [Unmatched receipts and supplier
  invoices](purchasing-reports.md).

## Coming from the old system

Replaces Allocate PO Invoice (`PCKt017`, with `PCKt017d` charges and `PCKt017s` splits). The
supplier's invoice number is recorded only here, not typed on the order book. Expense accounts on
board and charges, due dates from terms, tax, credit notes, control totals and **Edit** are new.

## Related

- [Code tables](../general/code-tables.md) (Supplier charges)
- [PO order book](po-order-book.md)
- [Delivery and finance area](../despatch-finance/README.md)
