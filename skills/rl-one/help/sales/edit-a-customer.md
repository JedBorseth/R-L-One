---
title: Edit a customer's details
summary: Change an account's billing address, credit and terms, tax code, trading flags, item letters, delivery terms, standing instructions and notes, make it inactive, or make it the house account for stock items.
screens: ["/customers/$code"]
roles: [sales, manager, admin]
---

# Edit a customer's details

Keep an account's details right: where it is, how it pays, how its goods are delivered and what
shows on its documents.

## Where

Sales → Customers → the account → **Edit** (top right). A side sheet opens. Needs `sales.edit`
(Sales / CSR, Manager, Admin).

## Steps

1. Change what you need. The sheet is in sections:
   - **Account**: Name, Rep, and **Status** (Active or Inactive).
   - **Contact**: Phone, Fax and Email.
   - **Billing address (bill-to)**: Street address (one line per row, up to 4), City, Province /
     state (two letters, like ON or WA), Country and Postcode. A US state sets the country to
     US; a state with the wrong country is refused. Invoices and quotes are addressed here; goods ship
     here too unless the customer has a default delivery address.
   - **Credit and terms**: Credit status, Credit limit, Payment terms ("30 days net"), Tax number.
   - **Tax and currency**: Tax code and Currency. A US account is pointed to the zero-rated
     export code Z. A new currency applies to new orders; orders already entered keep theirs
     ([Orders in US dollars](orders-in-us-dollars.md)).
   - **Trading**: Home or export, **Cash account**, **Apply delivery charge**, **PO number
     required**, and **House account** (Manager and Admin only, see below).
   - **Item numbers**: **Item letters (2 to 5)**, the start of the customer's item and quote
     numbers (`ZZA` gives `ZZA1000`).
   - **Delivery**: Delivery method (Our truck, Carrier, Customer pickup), Freight terms
     (Prepaid, Collect, Third party), Delivery window (Any time, Morning, Afternoon, or Between
     set times), **Call ahead** with a note for the driver, **Delivery code** (the area or
     carrier the goods go by, from Setup → Codes; freight can be priced by it; a code retired
     since stays on the account until you choose another), and **Billing
     address on the map** (paste a Google Maps link or coordinates; used to plan trips that
     deliver there).
   - **Standing instructions**: what applies to every order and delivery (see below).
   - **Notes**: Account notes.
2. Press **Save**. "Customer saved" confirms it.

## Good to know

- Only what you changed is saved. If someone else edits the account while your sheet is open,
  their changes stay.
- **Inactive** greys the account out in the list. Nothing is deleted.
- **PO number required**: order entry warns when an order is entered without the customer's PO
  number. Saving a second time goes ahead without it.
- **Standing instructions** apply to every order and delivery for the account: they show on
  the record, in order entry and on each sales order, print on every BOL and show to the driver.
  You can also change them straight from the record's **Standing instructions** panel
  (**Add** or **Change**). Something for one item only, like no overhang or a fixed pallet
  quantity, goes on that item's **Packing** instead ([An item's page](../estimating/item-page.md)),
  and something for one order only goes in that order's **Special instructions**.
- **Where goods ship**: to the default delivery address, else to the billing address. Change
  that on the [Delivery addresses](delivery-addresses.md) tab.
- **Cash account** is shown as a badge on the account and its orders. What else it should change
  is still being decided.
- **Tax code**: once set it can't be cleared here, only changed. A delivery address can carry its
  own tax code, which wins for goods delivered there ([Which tax code is
  used](delivery-addresses.md#which-tax-code-is-used)).
- **Item letters**: draft quotes take new letters straight away; items and sent quotes keep the
  numbers they have. `XXX` is kept for quotes with no customer. Left empty, the first item
  suggests letters.
- **Credit status** is described in [Put an account on stop](put-an-account-on-stop.md).
- The account code can't be changed here. It can only change when a prospect is converted.
- Every change is kept: **History** on the record shows who changed what.

## The house account

The house account holds RL's own generic boxes, sold to any customer. Its items are **stock
items**: any customer can order them in [order entry](enter-a-sales-order.md), each at their
own prices, and their stock is under **Finish stock** on [Stock](../purchasing-stock/stock.md).
Make an item a stock item by raising it for the house account, or by moving it there.

- Tick **House account** on the account's sheet and press **Save**. Only Manager and Admin
  (`setup.edit`) see the box.
- Only one account can be the house account. To change it, untick it on the old one first; RL
  One says which account holds it.
- The house account shows a **House account** badge. It never orders: it has no **New order**
  button, it is not offered in order entry or on a manual invoice, and an order for it is
  refused. Make its items for stock with a [stock job](../production/raise-a-stock-job.md).

## Coming from the old system

Replaces amending an account in Customer Details (`SLPm010`). The old system's many flags (FSC,
consignment, OTIF, GS1 and others) are not kept: only home or export, cash account and apply
delivery charge, the three RL Packaging uses. The old system's `STOCK` customer, which owns its
"stocked specs", is RL One's house account; the import marks it.

## Related

- [A customer's record](customer-record.md)
- [Manage delivery addresses](delivery-addresses.md)
- [Add and edit contacts](customer-contacts.md)
