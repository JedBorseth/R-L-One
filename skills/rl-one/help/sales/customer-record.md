---
title: A customer's record
summary: One account on one page: bill-to and default ship-to, standing instructions, its orders, invoices, quotes (print several together), items, prices, contacts, contact log, delivery addresses, CRM tasks, files and details.
screens: ["/customers/$code"]
roles: [sales, estimating, production, purchasing, accounts, manager, admin, readonly]
---

# A customer's record

Everything about one account. Open it from [Customers](customers.md), or from any customer code
shown as a link elsewhere in RL One. The address is `/customers/ZZACME`.

## Where

Sales → Customers → click the account. Needs `sales.view`.

## The header

The account's name, code, Type (Customer or Prospect), credit status (hover it for what it
means), **Cash account** and **Export** badges when set, **Inactive** when it is, and how long it
has been an account ("Since March 2024").

The pencil beside the code is **Change code** (`setup.edit`), for a code keyed wrong: see
[Change the account code](edit-a-customer.md#change-the-account-code).

Buttons, each shown only to those who may use it:

- **‹ 3 of 57 ›**: the previous or next one in the list you came from ([Lists and tables](../general/lists-and-tables.md)).
- **New order**: starts a sales order for this account (`orders.edit`).
  See [Enter a sales order](enter-a-sales-order.md).
- **Add contact** (`sales.edit`): see [Add and edit contacts](customer-contacts.md).
- **Merge into…** (`setup.edit`: Manager, Admin): for a customer entered twice. See
  [Merge a duplicate customer](edit-a-customer.md#merge-a-duplicate-customer).
- **Edit** (`sales.edit`): see [Edit a customer's details](edit-a-customer.md).
- **Convert to customer**, on a prospect (`sales.edit`): see
  [Convert a prospect](convert-a-prospect.md).

A customer that was merged into another says so under its name, with a link to the one that has
its records; it has none of these buttons. The one that stays says "Merged from" with the codes.

## Highlights

Four tiles: **Ordered, 12 months** (with the date of the last order), **Open orders** (value
left to ship), **Invoiced, 12 months** (goods on issued and posted invoices, net of credit notes) and **Open CRM tasks**.
The money is in C$: US dollar orders and invoices count at their order's rate, and a note under the
tiles says so when there are any.
Without `prices.view` the tiles count orders and invoices instead of showing money.

## Addresses and standing instructions

Under the highlights:

- **Addresses**: **Bill to** (the account's own address, which invoices and quotes go to) and
  **Default ship to** side by side. The default ship-to is the default delivery address, or
  "Same as billing address" when there is none; new orders, quotes and freight use it. The
  **Delivery addresses** button opens that tab (with a count of the other sites). An
  address there opens in Google Maps when you click it.
- **Standing instructions**: what applies to every order and delivery for this customer, like
  how pallets are wrapped or when the dock is open. They show in order entry and on each sales
  order, print on every BOL and show to the driver. **Add** or **Change** (`sales.edit`) edits
  them in place. Something for one item only goes on the item's Packing; something for one order
  only goes in its Special instructions.

## Tabs

| Tab | What it holds | Who sees it |
| --- | --- | --- |
| Orders | A chart of order value by month and every order, newest first: customer PO, order, date, status, lines, next due, outstanding, value. Click one to open it. | `orders.view` |
| Details | Account, delivery, billing and sales facts, account opening and status links (see [below](#details)). | everyone |
| Invoices | Invoices and credit notes (credit notes shown negative). Click one, or its order, to open it. | `invoicing.view` |
| Quotes | The account's quotes, newest first, one line each: quote number, title with the style, size and board after it, customer ref, type, the smallest quantity with its unit price, margin and total, status, approval, date, valid to (open quotes; amber once expired) and author. **+** shows its other prices. Customer ref and Approval show only when a quote has one. Click a row to open the quote. **Print quotes together** puts the ticked ones on one customer's copy (see below). **New quote** starts one for the account. | `estimating.view`; printing needs `prices.view` and the quote workings |
| Items | Every item on file for the account: customer ref, description, style, size (L × W × D), grade, status. Tick items and click **Print prices of … items** for their approved prices in one PDF ([Print an item's prices](../estimating/print-item-prices.md)). | `estimating.view`; printing needs `prices.view` and the quote workings |
| Samples | Samples asked for of any of the account's items: the job making each, when it was sent and the reply, with **New sample** and the same buttons as the [Samples](../estimating/samples.md) list. | `estimating.view` |
| Prices | The account's price lists and its recent price changes. See [Change a customer's prices](change-customer-prices.md). | `prices.view` |
| Complaints | What the customer [complained about](complaints.md) and what was done about it, newest first. **Raise complaint** starts one. | `orders.view`; raising needs `orders.edit` |
| Contacts | The people you deal with, with their job, phone, mobile, email and notes. | everyone who can open the record |
| Contact log | Calls, visits, emails and meetings, newest first. **Log activity** adds one. | everyone; logging needs `sales.edit` |
| Delivery addresses | Other places the goods go, each with who to ask for there. | everyone; changes need `sales.edit` |
| CRM tasks | Follow-ups on the account, open and done. **New task** adds one. | everyone; changes need `sales.edit` |
| Documents | Files for the account (credit application, drawings, emails): drop files on it or choose **Upload files**. See [Files on a record](../general/files-on-records.md). | needs `contacts.view` |
| Comments | The [conversation about the account](../general/comments-and-notifications.md). | everyone |
| History | Who changed what on the account, newest first. | everyone |
| Notes | The account's notes. | everyone |

A tab with something in it is tinted and shows how many; see
[A record's tabs](../general/record-tabs.md). On a phone, swipe the row of tabs sideways.

Money columns (order value, outstanding, invoice totals, quote prices) are hidden from staff
without `prices.view`; a quote's margin needs `margins.view` too.

### Print several quotes together

On the **Quotes** tab the open quotes that can go to the customer start ticked. Untick any you
are not sending, then click **Print *n* quotes together**: they open as one
[customer's copy](../estimating/quote-customers-copy.md), to print or save as one PDF. If a
ticked quote needs approval or was converted by AI and not checked yet, the tab says why above
the list and the button waits until you untick it. Up to 20 quotes go on one document.

## Details

The second tab, right after the account's orders. Its panels:

- **Account**: phone, email, fax, rep, home or export, item letters, alternate code, and its area,
  classification, sector, market and enquiry source (**Segment**).
- **Delivery**: terms, call ahead, proof of delivery (emailed or not), signed BOL (when it is required before invoicing), delivery charge, delivery
  code (with its description), zone and restrictions (each when set).
- **Billing**: payment terms, credit limit, cash account, tax code ("Not set: invoices can't
  be issued" when missing), tax number, currency, whether a PO number is required on every order,
  and invoices by email.
- **Sales**: the pipeline stage (when it has one), last contact, last quote, last order,
  potential per year, and a lapsed reason
  when one is set. An account marked no further contact says so in place of its last contact.
  The dates are worked out from the contact log, quotes and orders.
- **Account opening** (prospects, and customers converted in RL One): the new customer form and
  credit application, received or not. See [Convert a prospect](convert-a-prospect.md).
- **Customer status link** (needs `orders.view`): links that show this customer all their open
  orders. See [Send a customer an order-status link](order-status-links.md).

What the first four show is set on [Edit](edit-a-customer.md), apart from the dates and the
potential.

## Good to know

- An unknown or mistyped code shows "No customer …" with a link back to all customers.
- The figures update by themselves when someone else changes the account; there's no need to
  reload.

## Coming from the old system

Brings together Customer Details (`SLPm010`) and its tabs, Prospect Details (`PCKm006`),
Delivery Addresses (`PCKm015`), Specifications By Customer (`PCKe006`) and Orders by Customer
(`PCKe004`).

## Related

- [Edit a customer's details](edit-a-customer.md)
- [Log a call, visit or email](log-customer-contact.md)
- [Manage delivery addresses](delivery-addresses.md)
- [Add, edit, complete or delete a CRM task](manage-a-crm-task.md)
