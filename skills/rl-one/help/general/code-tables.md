---
title: Code tables
summary: Add, change, retire and restore the small code lists other records refer to (reps, areas, units, tax codes, reasons, stock locations…).
screens: ["/setup/codes"]
roles: [admin, manager, sales, estimating, production, purchasing, accounts, readonly]
---

# Code tables

The small code lists other records pick from: reps, areas, units, tax codes,
downtime reasons, stock locations and so on. "Codes are never deleted: retire them instead."

## Where

Setup → Company and access → **Code tables** (Setup starts folded in the sidebar: click its
heading). Anyone who can view setup can look; only Admin and Manager can add, change, retire or
restore, except **Income accounts**, **Charge items** and **Supplier charges**, which Accounts and
Order desk can keep too, and the **Supplier contracts** under Outside processes, which Quoting can
keep (`rates.edit`).

## The tables

| For | Code tables |
| --- | --- |
| Customers and CRM | Reps, Areas, Classifications, Markets, Sectors, Enquiry sources, Lapsed reasons, Lost reasons, Outcomes, CRM task types, Complaint reasons |
| Delivery | Delivery codes, Zones |
| Quoting | Stock inks |
| Pricing and invoicing | Units, Currencies, Tax codes, Charge items, Income accounts |
| Production | Operation codes, Cost centres, Outside processes, Operators, Reasons, Downtime reasons, Waste reasons |
| Stock and purchasing | Warehouses, Stock locations, Pallet types, Standard PO notes, Buyers, Supplier charges |

## Steps

1. Pick the table in **Code table**. Tick **Include retired** to see retired codes too.
2. To add a code, fill in **Add a code** at the top: **Code** (1–20 letters, digits,
   spaces and `_ . / -`), **Description**, **Sort order** (a whole number; lower comes first in
   pick lists), and any details the table has. Click **Save**. A code already in the table, retired
   ones too, is refused and nothing changes.
3. To change a code, click its row or **Edit**: it loads into the form, now headed **Change** and the
   code. Change the description, sort order or details and **Save**. **Clear** empties the form.
4. To stop a code being offered, click **Retire**. When something still uses it, RL One says what (for
   example "12 customers and 3 delivery addresses") and asks: **Retire it** or **Keep it**. **Restore**
   brings it back.

## Details some tables have

- **Units**: the kind of unit (Quantity, Measure, Weight, Volume, Pallet, Percent) and how many
  one price covers (0 for a lot price). That number is for units that count pieces: a tonne, a
  pallet or 1,000 ft² is always priced per one of itself. Two codes for the same unit (EAC and EA,
  M2 and SQM) show once in the lists. A unit that covers one of something else than a piece (a
  case, a roll, a litre) is for buying: a sale can't be priced in it.
- **Tax codes**: the rate, optionally split into named parts (such as GST and PST), and a
  registration number that prints for that tax.
- **Classifications**: a margin range (from % to %) and a nominal code.
- **Pallet types**: what an empty pallet weighs, in pounds. Sizes, their stock, supplier and minimum
  are kept on [Empty pallets](../purchasing-stock/empty-pallets.md).
- **Warehouses**: which one is the **Default warehouse** (exactly one).
- **Stock locations**: **Customer site of** a customer's account code, for stock held at a
  customer.
- **Cost centres**: a default stock location, material/overhead/subcontract percentages, daily
  order intake and shipping budgets, and which is the **Default cost centre**.
- **Operation codes**: Manual time, Multi-op, Outside process.
- **Outside processes**: expense codes, and below the list, **Supplier contracts**: who does
  each process, at what cost, any blanket PO, and the preferred supplier that fills in a new
  outwork PO.
- **Standard PO notes**: this table has **Note text** in place of **Description**, a box of
  several lines: the text that goes on the purchase order. **Add standard note** on a
  new PO, a PO's **Edit** and the back-to-back dialog copies it into the PO's notes (see
  [Raise a purchase order](../purchasing-stock/raise-a-purchase-order.md)). A retired note is
  no longer offered, and changing a note does not change POs already raised. A note whose text
  is only its own code is not offered: that is how an empty block came across from the old
  system.
- **CRM task types**: the **Initial default task** raised to follow up a quote when it's sent.
- **Income accounts**: which is the **Default income account** (exactly one), and below the
  list, **What goes to each account**: the income, stock and cost accounts of each style and of bought-in
  goods, pallets, order charges, freight, board, rolls and supplies; then the items with their own.
- **Charge items**: whether each **Earns no commission** and which **One-time charges of a quote** are
  billed as it, with an **Income account**, **Usual price** and **Per**, and **Tax code**, which
  fill a manual invoice line or a [charge on an order](../sales/order-charges.md) ([income accounts and charge items](../despatch-finance/income-accounts-and-charge-items.md)).
- **Supplier charges**: what suppliers bill besides goods (freight, a tariff, a setup), each with its
  **Expense account**. Picking one on a
  [supplier invoice](../purchasing-stock/match-a-supplier-invoice.md) or on a
  [purchase order](../purchasing-stock/purchase-order-page.md) fills the charge in.
- **Stock inks**: the description is the ink's name as it should read on a quote (`Black`). They
  are suggested when a quote's colours are named. The list starts empty.
- **Delivery codes** and **Zones**: a delivery price and what it's per.
- **Reps**: their **Email** and **Phone**, printed with their name on a quote so the customer knows
  who to ask, and their **Commission %** for
  [Sales by rep](../despatch-finance/sales-by-rep.md), which only Accounts, Manager and Admin see. All
  optional.
- **Reps, Operators, Buyers**: the description is the person's name; it
  suggests staff names as you type.
- **Operators**: below the list, **Operator accounts** link each operator to a Microsoft 365
  account ([Operator accounts](operator-accounts.md)).

## Good to know

- Codes can't be renamed: add the new code and retire the old one.
- Capitals don't make a new code: `abc` is refused when the table has `ABC`.
- Changing a code that was retired keeps it retired: RL One says so, with a **Restore** button.
- A tax rate is 0 to 100%.
- Two people can change the same code: each save changes only the fields that person changed.
- A retired code stays on every record that already uses it; it just isn't offered for new ones. A
  retired **tax code** still taxes the customers and addresses that have it: their pages and pending
  invoices say **Code is retired** until you pick another.
- Changes are kept in History like any record.
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](record-history.md)).

## Coming from the old system

Each table was its own maintenance program in the old system (Classification Types `PCKm018`,
Market Codes `SLPm003`, Delivery Codes `PCKm017`, Operation Codes `WIPm003`, Reasons `WIPm004`
and others). Operation codes no longer need a password. Flutes, styles, board grades, machines,
transport and freight have their own Setup screens.

## Related

- [Operator accounts](operator-accounts.md)
- [Company details](company-details.md)
