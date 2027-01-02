---
title: Edit a customer's details
summary: Change an account's billing address, classification, no further contact and lapsed reason, credit and terms, email invoices, tax code, trading flags, item letters, delivery terms, email proof of delivery, delivery code, zone and restrictions, standing instructions and notes, make it inactive, change its account code, or make it the house account for stock items.
screens: ["/customers/$code"]
roles: [sales, manager, admin]
---

# Edit a customer's details

Keep an account's details right: where it is, how it pays, how its goods are delivered and what
shows on its documents.

## Where

Sales → Customers → the account → **Edit** (top right). A window opens with the whole account in it,
its groups side by side. Needs `sales.edit` (Sales / CSR, Order desk, Quoting, Accounts, Manager,
Admin).

## Steps

1. Change what you need. The **?** beside each group's title says what its fields do. The groups:
   - **Account and contact**: Name, **Status** (Active or Inactive), Rep, **Alternate code**
     (another code the account is known by, such as its code in accounting), **Item letters (2 to
     5)** (the start of the customer's item and quote numbers: `ZZA` gives `ZZA1000`), Phone, Fax
     and Email.
   - **Billing address**: Street address (one line per row, up to 4), City, Province / state (its name or two
     letters, like ON or WA), Postcode, Country and **Billing address on the map** (paste a Google
     Maps link or coordinates; used to plan trips that deliver there). A US state sets the country
     to US; a state with the wrong country is refused. Invoices and quotes are addressed here;
     goods ship here too unless the customer has a default delivery address.
   - **Credit, tax and trading**: Credit status, Credit limit, Payment terms ("30 days net"), Tax
     code, Currency, Tax number and Home or export, then the ticks: **Cash account**, **PO number
     required**, **Email invoices** (the account takes its invoices by email), **Apply delivery
     charge** and **House account** (Manager and Admin only, see below). When the tax code isn't
     the one [Tax by province](../general/tax-by-province.md) has for the customer's province or
     country, a note under it says which that is. A new currency applies to new orders; orders already entered
     keep theirs ([Orders in US dollars](orders-in-us-dollars.md)).
   - **Sales**: **Stage** (where it stands in the sales pipeline: Lead, Qualified, Quoted, Follow
     up, Not a fit or Lost; None takes it out), **Lapsed reason** (why it stopped buying; "Not
     lapsed" takes it off), **Classification**, **Area**, **Market**, **Sector** and **Enquiry
     source** (each can be left at none), and **No further contact** (the account is not to be
     contacted again). Lapsed reason and each of the codes show once Setup → Codes has some.
   - **Delivery**: Delivery method (Our truck, Carrier, Customer pickup), Freight terms
     (Prepaid, Collect, Third party), Delivery window (Any time, Morning, Afternoon, or Between
     set times), **Call ahead** with a note for the driver, **Delivery code** (the area or
     carrier the goods go by, from Setup → Codes; freight can be priced by it; a code retired
     since stays on the account until you choose another), **Zone** (shown once Setup → Codes
     has zones), **Usual carrier**, **Freight class** and **Bill freight to** (filled in on each new
     BOL that goes by carrier; a delivery address can have its own), **Email proof of delivery** (email the customer the signed proof when our driver
     delivers; see below), **Signed BOL required to invoice** (see below), **Notify before shipping** and **Invoice before shipping** (see below) and **Delivery restrictions** (40ft trailer, Short vehicle, Tail lift,
     Pallet truck, 24h booking).
   - **Instructions and notes**: **Standing instructions**, what applies to every order and
     delivery (see below), **Driver only** (see below), and Account notes.
2. Press **Save**. "Customer saved" confirms it.

## Good to know

- Only what you changed is saved. If someone else edits the account while yours is open,
  their changes stay.
- **Changing the Rep** shows **Move … open follow-ups to …** when the account has some, ticked to
  start: its quotes' follow-ups, and other open tasks on the account the old rep holds, go to the new
  one, who is told on the bell. Untick it to leave them where they are. When no member of staff is
  linked to the new rep ([User preferences](../general/user-preferences.md)) they stay.
- **Inactive** greys the account out in the list. Nothing is deleted.
- **PO number required**: order entry warns when an order is entered without the customer's PO
  number. Saving a second time goes ahead without it.
- **Standing instructions** apply to every order and delivery for the account: they show on
  the record, in order entry and on each sales order, print on every BOL and show to the driver.
  You can also change them straight from the record's **Standing instructions** panel
  (**Add** or **Change**). Something for one item only, like no overhang or a fixed pallet
  quantity, goes on that item's **Packing** instead ([An item's page](../estimating/item-page.md)),
  and something for one order only goes in that order's **Special instructions**.
- **A supplier with the old address**: if you change the billing address and a PO already sent is
  delivered straight there, a message names it ([what to
  do](change-order-details.md#when-a-supplier-delivers-it)).
- **Where goods ship**: to the default delivery address, else to the billing address. Change
  that on the [Delivery addresses](delivery-addresses.md) tab.
- **Stage** shows beside the account type at the top of the record and under **Sales** on its
  **Details** tab,
  and is a column and filter on the [Customers](customers.md) list. Converting a prospect to a
  customer clears it.
- **No further contact** and **Lapsed reason** show under **Sales** on the record's **Details** tab. The
  Marketing campaign export (Reports → Exports) leaves out every account marked no further
  contact, and its **Lapsed accounts only** filter picks the accounts with a lapsed reason. Neither
  one stops orders or makes the account inactive: use **Status** for that.
- **Email invoices** puts a mail icon beside the account's invoices on the Invoices list, so
  whoever sends them knows. The icon shows only when the account also has an **Email**. RL One
  does not send the email itself yet.
- **Email proof of delivery** (off until ticked): when our driver confirms an all-good delivery,
  the customer is emailed the signed proof (the signature, never the photo) at the delivery
  address's contact email, else the order's contact. Short, damaged or refused deliveries are
  sent by hand from the BOL. See [Email proof of delivery](../despatch-finance/email-proof-of-delivery.md).
- **Signed BOL required to invoice** (off until ticked): for a customer who won't pay without the
  signed bill of lading. An invoice for a shipment to them can't be issued until its BOL has a
  [proof of delivery](../despatch-finance/proof-of-delivery.md). It holds their invoices that are
  still To issue too.
- **Notify before shipping** and **Invoice before shipping** (off until ticked): a BOL to this
  customer can't ship until whoever ships it ticks **Customer told** or **Invoice sent**
  ([how it works](../despatch-finance/despatch-order-lines.md#notify-first-and-invoice-before-shipping)).
  One [delivery address](delivery-addresses.md) can ask for it on its own.
- **Driver only** is a note the customer never sees: it is copied to each new BOL and shows on the
  trip's drop list and in driver mode, but doesn't print on the BOL. A delivery address's own note
  is used instead when it has one.
- **Delivery restrictions** here are for deliveries to the billing address; each delivery
  address has its own ([Delivery addresses](delivery-addresses.md)). A trip warns when its truck
  doesn't meet a tail lift or short vehicle restriction.
- **Delivery code** and **Zone** price the account's freight when Setup → Freight works freight
  out by delivery code or by zone; a delivery address can carry its own.
- **Cash account** is shown as a badge on the account and its orders. What else it should change
  is still being decided.
- **Tax code**: once set it can't be cleared here, only changed. Goods delivered to another
  province take that province's code, or the delivery address's own ([Which tax code is
  used](delivery-addresses.md#which-tax-code-is-used)). A **Tax warning** at the top of the customer
  means the code isn't the one [Tax by province](../general/tax-by-province.md) has where it is billed,
  has no rate, or is missing. A customer charged GST only where there is PST gets a note beside its
  **Tax code** until its PST number is under **Tax number**.
- **Item letters**: draft quotes take new letters straight away; items and sent quotes keep the
  numbers they have. The customer's count carries on: with `ZZA1000` and `ZZA1001` already made,
  changing the letters to `ZZB` makes the next new quote or item `ZZB1002`. To give an existing
  item the new letters, a manager or admin renumbers it from its item page ([Renumber an
  item](../estimating/copy-move-archive-items.md#renumber-an-item)). Letters another customer
  uses are refused. `XXX` is kept for quotes with no customer. Left empty, the first item
  suggests letters.
- **Credit status**, **Credit limit** and **Payment terms** are set by Accounts (`credit.edit`:
  Accounts, Manager, Admin). Everyone else sees them greyed out and saves the rest of the
  account as usual. Credit status is described in
  [Put an account on stop](put-an-account-on-stop.md).
- A customer with no payment terms shows **None set** on its page: its invoices print no terms and no
  due date. Invoices → **Terms: No payment terms** lists the invoices still
  to issue that this affects.
- **Payment terms** are your own words, and RL One works the due date out from them. "Net 30" and "30
  days" count from the invoice date; "Net 30 EOM" and "Net 10th prox" from the end of the invoice's
  month; "COD" and "Due on receipt" are due the same day. A line under the box says how it read them, or
  that they give no due date.
- With credit status **Pro forma**, **First orders paid for before shipping** says how many of the
  first orders are [prepaid](orders-paid-before-shipping.md); empty is every order. Accounts set it too.
- The account code isn't in this window. To change it, see below.
- Every change is kept: **History** on the record shows who changed what.

## Change the account code

For a code that was keyed wrong. The account keeps everything and takes the new code.

1. On the record, click the pencil beside the account code (**Change code**). Needs `setup.edit`.
2. Type the **New account code**: letters and digits, up to 10. It is upper-cased as you type.
3. Press **Change code**. The record reopens under the new code.

- Contacts, delivery addresses, items, quotes, orders, invoices, comments, files and history all
  follow. Item and quote numbers don't change: they start with the item letters, not the code.
- A code another account has is refused: "That account code is already taken".
- Links and bookmarks to the old code stop working ("No customer …").
- An account can't be deleted. One keyed by mistake is given the right code, merged into the
  account it duplicates, or set inactive.
- If records are brought over from the old system again, an account that came from there is
  still found: RL One remembers the code it came under, so its details, items, orders, shipments
  and invoices land on the renamed account and no second account is made. The import's report
  lists it under "Accounts renamed in RL One (imported under their new code)". This also holds
  for an account added in RL One that the old system has under the same code, once an import
  has met it.
- A prospect's code can also be changed when it is [converted](convert-a-prospect.md).

## Merge a duplicate customer

For one customer entered twice. Everything on the duplicate moves to the customer that stays. This
can't be undone, so check which one to keep first.

1. Open the **duplicate**: the one to close. Press **Merge into…**. Needs `setup.edit` (Manager,
   Admin).
2. Pick the **Customer that stays**. The window lists what would move: how many orders, quotes,
   quote requests, items, BOLs, invoices, complaints, contacts, delivery addresses, CRM tasks and files.
3. Press **Merge customers**. The customer that stays opens, with all of it.

- The one that stays keeps its own name, address, terms, credit and notes. Copy anything you want
  from the duplicate first.
- The duplicate's address is added to its delivery addresses when it is a different place, so past
  and open orders still say where they went.
- When both have a price for the same item, the price on the one that stays is kept.
- A one-order credit pass on the duplicate is cancelled: give a new one if it is still needed.
- Document and item numbers don't change. Comments, watchers and [status
  links](order-status-links.md) move too.
- The duplicate stays on file, **Inactive** and off the list. Its page says where its records went.
- It is refused, with the reason, when the two trade in different currencies, when a customer would
  go into a prospect (merge the other way round), when the duplicate is on stop and the other isn't,
  and for the house account.

## The house account

The house account holds RL's own generic boxes, sold to any customer. Its items are **stock
items**: any customer can order them in [order entry](enter-a-sales-order.md), each at their
own prices, and their stock is under **Finish stock** on [Stock](../purchasing-stock/stock.md).
Make an item a stock item by raising it for the house account, or by moving it there.

- Tick **House account** in the account's **Edit** window and press **Save**. Only Manager and Admin
  (`setup.edit`) see the box.
- Only one account can be the house account. To change it, untick it on the old one first; RL
  One says which account holds it.
- The house account shows a **House account** badge. It never orders: it has no **New order**
  button, it is not offered in order entry or on a manual invoice, and an order for it is
  refused. Make its items for stock with a [stock job](../production/raise-a-stock-job.md).

## Coming from the old system

Replaces amending an account in Customer Details (`SLPm010`). The old system's many flags (FSC,
consignment, OTIF, GS1 and others) are not kept: only home or export, cash account and apply
delivery charge, the three RL Packaging uses. Its classification, delivery code, alternate code,
Email Invoices? tick and the Access button's delivery restrictions are in the same window here,
and so are the Sales Diary's No Further Contact? tick and Lapsed Reason. The old system can't
change an account code: staff Delete the account and key it again. RL One never deletes an
account; **Change code** corrects the code and keeps everything on it. The old system's `STOCK` customer, which owns its
"stocked specs", is RL One's house account; the import marks it.

## Related

- [A customer's record](customer-record.md)
- [Manage delivery addresses](delivery-addresses.md)
- [Add and edit contacts](customer-contacts.md)
