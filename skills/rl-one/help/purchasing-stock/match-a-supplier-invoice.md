---
title: Match a supplier invoice
summary: Allocate a supplier's invoice to the goods received it bills, with split receipts, price differences and charges, then mark it posted.
screens: ["/supplier-invoices", "/supplier-invoices/new", "/supplier-invoices/$id"]
roles: [purchasing, accounts, manager, admin]
---

# Match a supplier invoice

When a supplier's invoice arrives, match it to the receipts it bills. What is received and not
yet matched is the goods-received-not-invoiced accrual. Nothing is sent to QuickBooks from here: **Export CSV** gives accounting a file.

## Where

Purchasing → **Supplier invoices** (needs `costs.view`). **Allocate invoice** needs
`purchasing.edit` too (Purchasing / Stores, Manager, Admin). **Mark posted** needs
`invoices.issue` (Accounts, Manager, Admin).

## Steps

1. Click **Allocate invoice**.
2. Enter the **Supplier code**, **Supplier invoice no.** and **Invoice date** (today to start
   with), and optionally **Internal ref** and **Due date** (not before the invoice date).
3. **Receipts not yet invoiced** lists the supplier's receipt lines with something still to
   match (**To match**, **Unit cost**, **PO value**). Tick each receipt the invoice bills.
4. To bill only part of one, type a **Quantity** (a split). Where the supplier charged a
   different amount, type the **Invoiced value**; the **Variance** shows.
5. Under **Charges**, **Add charge** for delivery or anything else with no receipt behind it:
   a description and a value. Amounts can have a thousands comma, like 1,250.50.
6. Check **Allocate**: Receipts, Charges, **Invoice total** and **Variance from PO prices**.
   If there is a variance, tick **Accept the difference from the PO prices**.
7. Click **Allocate invoice**.

## The invoice's page

Shows the supplier, dates and references, and each line: **GRN**, **Received**, **PO / line**,
**Advice no.**, **Part**, **Quantity**, **PO value**, **Invoiced**, **Variance**, **Nominal**.

- **Clear** takes a receipt or charge off the invoice; the receipt goes back on the list
  waiting for an invoice. Clearing the last line removes the invoice.
- **Mark posted** once accounting has keyed it, with an optional **Accounting reference**. A
  posted invoice no longer changes.
- **Documents** keeps the supplier's own invoice (a PDF or a scan), **Comments** what is said about
  it and **History** who changed it ([A record's tabs](../general/record-tabs.md)).

## The list

To open one invoice, press ⌘K and type its number, your internal ref or a PO it bills (needs
`costs.view`). Filter by **Supplier code**, **Invoice no.**, **Status** (entered or posted) and **Dated from /
to**. Columns: **Invoice no.**, **Supplier**, **Date**, **Due**, **Internal ref**, **POs**,
**Lines**, **Total**, **Variance**, **Status**.

**Export CSV** downloads every line of the invoices the filters match, for accounting to key or
import into QuickBooks: invoice number and dates, supplier, currency and exchange rate, GRN, PO
and line, product, expense account, quantity, PO value and invoiced value. Delivery and other
charges are rows with **Charge** Y. To hand over only what is new, filter **Status** to entered,
export, then **Mark posted** each one once it is keyed.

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
supplier's invoice number is recorded only here, not typed on the order book.

## Related

- [PO order book](po-order-book.md)
- [Delivery and finance area](../despatch-finance/README.md)
