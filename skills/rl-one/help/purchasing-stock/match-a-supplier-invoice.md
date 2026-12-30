---
title: Match a supplier invoice
summary: Allocate a supplier's invoice to the goods received it bills, with expense accounts and a due date, correct it, see what is due, and mark one or several posted.
screens: ["/supplier-invoices", "/supplier-invoices/new", "/supplier-invoices/$id"]
roles: [purchasing, accounts, manager, admin]
---

# Match a supplier invoice

When a supplier's invoice arrives, match it to the receipts it bills. What is received and not
yet matched is the goods-received-not-invoiced accrual. Nothing is sent to QuickBooks from here: **Export CSV** gives accounting a file.

## Where

Purchasing → **Supplier invoices** (needs `costs.view`). **Allocate invoice** needs
`purchasing.edit` too (Purchasing / Stores, Manager, Admin), so Accounts can't match. **Edit**
needs `purchasing.edit` or `invoicing.edit` (those roles and Accounts). **Mark posted** needs
`invoices.issue` (Accounts, Manager, Admin).

## Steps

1. Click **Allocate invoice**.
2. Pick the **Supplier** (search by name or code), and enter the **Supplier invoice no.** and
   **Invoice date** (today to start with), and optionally an **Internal ref**. The **Due date**
   fills in from the supplier's payment terms; type another, or clear it for none.
3. **Receipts not yet invoiced** lists the supplier's receipt lines with something still to
   match (**To match**, **Unit cost**, **PO value**). Tick each receipt the invoice bills.
4. To bill only part of one, type a **Quantity** (a split). Where the supplier charged a
   different amount, type the **Invoiced value**; the **Variance** shows.
5. **Expense account** on each ticked receipt is what accounting keys the line to. It starts with
   the PO line's nominal, else the supplier's default nominal; change it if this one differs.
6. Under **Charges**, **Add charge** for delivery or anything else with no receipt behind it.
   Pick the **Type of charge** (freight, a tariff, a setup) to fill the description and expense
   account, or type them, then the value. Amounts can have a thousands comma, like 1,250.50.
7. Check **Allocate**: Receipts, Charges, **Invoice total** and **Variance from PO prices**.
   If there is a variance, tick **Accept the difference from the PO prices**.
8. Click **Allocate invoice**.

## The invoice's page

Shows the supplier, dates and references, and each line: **GRN**, **Received**, **PO / line**,
**Advice no.**, **Part**, **Quantity**, **PO value**, **Invoiced**, **Variance**, **Expense account**. Money in
another currency says so ("$40.00 USD").

- **Clear** takes a receipt or charge off the invoice; the receipt goes back on the list
  waiting for an invoice. Clearing the last line removes the invoice.
- **Edit** corrects the supplier's number, the dates, the internal ref, the notes and each line's
  expense account while the invoice is entered. **History** keeps what they were. To change a
  receipt or a charge's value, **Clear** the line and allocate it again.
- **Mark posted** once accounting has keyed it, with an optional **Accounting reference**. A
  posted invoice no longer changes.
- **Documents** keeps the supplier's own invoice (a PDF or a scan), **Comments** what is said about
  it and **History** who changed it ([A record's tabs](../general/record-tabs.md)).

## The list

To open one invoice, press ⌘K and type its number, your internal ref or a PO it bills (needs
`costs.view`). Filter by **Supplier**, **Invoice no.**, **Status** (entered or posted), **Dated from /
to** and **Due by**. The line under the filters says how many match and what they come to, in each
currency. Columns: **Invoice no.**, **Supplier**, **Date**, **Due**, **Internal ref**, **POs**,
**Lines**, **Total**, **Variance**, **Status**.

**What is due:** set **Due by** to a day. The list shows what is due by then, soonest first, with the
total, and says how many have no due date. RL One doesn't know what has been paid.

**Several at once:** tick entered invoices (the box in the heading ticks all that are loaded), then
**Mark posted** in the bar at the bottom. They share one **Accounting reference**, and it can
download the CSV of just those. If one of them can't be posted, none is.

**Export CSV** downloads every line of the invoices the filters match, for accounting to key or
import into QuickBooks: invoice number and dates, supplier, currency and exchange rate, GRN, PO
and line, product, expense account, quantity, PO value and invoiced value. Delivery and other
charges are rows with **Charge** Y. To hand over only what is new, filter **Status** to entered,
export, then tick them and **Mark posted** once they are keyed.

## Good to know

- Allocating more lines to an entered invoice with the same number adds them to it. Case and
  spaces in the number don't matter ("inv-77" is INV-77). Once you stop typing in the **Supplier
  invoice no.** box, the page says if that invoice is already entered, so a re-keyed invoice is caught.
- A charge the invoice already has (same description and value) is refused: it was entered
  before.
- A **Quantity** left blank bills all of the receipt; one that is 0, negative or not a number is
  refused, never taken as all of it.
- Two people matching the same receipt at the same moment can't both bill it: the second is
  told it is already on a supplier invoice.
- The PO order book shows each line's invoices and "Inv comp" from this matching.
- A receipt on an invoice can't be cancelled until it is cleared from it.
- Every difference and charge, by supplier, PO or job: **Supplier price differences** in
  [Purchasing reports](purchasing-reports.md).
- What is still waiting: [Unallocated purchase receipts](purchasing-reports.md).

## Coming from the old system

Replaces Allocate PO Invoice (`PCKt017`, with `PCKt017d` charges and `PCKt017s` splits). The
supplier's invoice number is recorded only here, not typed on the order book. Expense accounts on
board and charges, due dates from terms, and **Edit** are new.

## Related

- [Code tables](../general/code-tables.md) (Supplier charges)
- [PO order book](po-order-book.md)
- [Delivery and finance area](../despatch-finance/README.md)
