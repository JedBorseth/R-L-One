# Sales order types

Order types the owner asked for in the go-live questionnaire (S6, 2026-12-14) beyond a plain
order line. Multi-component orders (kits) are described with their own work.

## Call-offs

A call-off schedule splits an order line into planned instalments: each has a delivery date,
a quantity and the customer's call-off (release) reference. A blanket order is an order line
for the whole agreed quantity with a schedule; the customer calls off instalments against it.

The old system keeps the same thing as delivery slots on a line (`PCKt001es`: date, quantity,
identifier), switched off at RL Packaging (`calloffsused = N`). Its works order is for the
line's whole quantity, whatever the slots say.

**Production makes the whole quantity up front.** The line keeps one works order for
its full quantity, due on the line's due date. Finished
stock is booked to the job's pallets, which are held for that line, and each instalment takes
its quantity from them when it is despatched. This is what the old system does, it keeps one job
per line (job sheets, planning, costs and pallet labels all assume that), and it matches how
RL Packaging holds stock for a customer: pallets allocated to the customer's job. If a
customer wants runs made per instalment instead, enter each run as its own order line.

Rules (`CallOffRepo`, `DespatchService`):

- Staff enter and amend the whole schedule at once (`setCallOffs`, the order screen's
  "Call-off schedules" panel). Instalments are numbered 1, 2, 3 in date order. Together they
  may not exceed the line's quantity; the rest is the **unscheduled** balance, not yet called
  off: what is left to ship less what the instalments still have to deliver, so one that shipped over
  leaves less. The line's quantity cannot be cut below its schedule.
- A new instalment starts from the last: as many, a week later. **Fill in** makes all that are left in
  one go (so many every week, two weeks or month from a date), the last taking the remainder
  (`filledCallOffs`).
- An instalment's **despatched** quantity is the sum of the despatch lines that name it on
  despatch notes not cancelled; cancelling a despatch gives the quantity back. An instalment
  cannot be cut below what it has despatched, or removed once anything has. One that shipped over its
  quantity may stay as it is, so the later ones can still be changed.
- The despatch due list (`listDespatchableLines`) shows a line with a schedule as one row per
  instalment still to deliver, on the instalment's date, for its outstanding quantity (capped
  at what the line has left), then one row for the unscheduled balance ("Not scheduled"), on the
  last instalment's date or the line's due date if that is later.
- Each despatch line names the instalment it delivers (`callOffId`; by default the earliest
  outstanding one; null for the unscheduled balance), so each instalment is despatched, and invoiced, on its own. The invoice
  line reads "… (call-off REF)" so the customer can match it to the call-off.
- The line's **remaining** balance is its quantity less everything despatched against it.
  The line closes as any line does: when everything is despatched, or a despatch closes it.
  Completing its job never closes it while anything is left to ship, and leaves the stock it
  still needs on the job's pallets.
- The line is **late** when its next unshipped instalment's date has passed, whatever its own due
  date, and only the instalments missed count as late (`deliveries.ts`: the overview, the order
  list, order lines and the order screen; `nextDueOn` on a line). Its job counts as late on the
  overview by the same date. The job's own due date, which planning works back from, stays the
  line's: set the line's due date to the first instalment's when the stock is needed by then.
- The customer's status page lists the instalments, each with its progress and ETA.

## Deliver-to prices

A deliver-to price is a customer price list for one of the customer's delivery addresses
(`customer_prices.delivery_address_id`). It has the same bands, history and live flag as the
customer's default list (the one with no address), and is edited the same way: from Customer
prices and the customer's Prices tab ("Deliver-to price…" on a list), or from the delivery
address card ("Prices").

The old system has the same screen (`PCKt001dd`, deliver-to prices per address and break),
unused at RL Packaging.

"Margins" on a deliver-to list (`PCKt015a`; `getDeliverToPricing`, `approveDeliverToPrices`)
shows each band's cost from the item's costed quantity breaks, with the allowance (markup) and
margin; typing either works the price out. Recost moves each price by the change in cost since
it was last approved, and Approve saves the prices with those costs and who approved them. A
later change to the bands, by hand or by a price increase, clears the approval; it never stops
an order. On a US$ list the costs are shown in US dollars, at the US$ selling rate. Costs need
`costs.view`, approving `prices.edit`.

Deliver-to prices come second to a quoted break, as every band does ("How a line is priced").

A customer price increase raises every live list of the customers it covers, deliver-to lists
included, and undo puts them back.

## How a line is priced

One rule (`OrderPricing.price`) prices a line everywhere: order entry and its preview,
`createOrderFromSpec`, `addOrderLine`, re-pricing an amended line, and manual invoice lines
(go-live questionnaire Q2 and S6, 2026-12-14). A price typed on the line wins. Otherwise:

1. The spec's quantity break quoted for **exactly** the quantity.
2. Else the customer's price list, once staff have set it: the live deliver-to list of the order's delivery address if it
   has a band at or below the quantity, else the default list's band.
3. Else the nearest price on file: the highest break below the quantity, or below them all the first
   break's or band's, whichever starts nearer. The proposal's `fromQuantity` is then above
   `orderQuantity`, and the line says "Below the first break of 240: check the price". An item with no
   break takes the list its first order started (`customer_prices.started_by_order`), which prices
   nothing else until staff save it.
4. Else nothing: the item has no price on file, and the line needs a typed one.

Step 3 is left out (`quotedOnly`) for manual invoice lines and for an order moved to another
customer. [departures.md](departures.md), "A quantity between or below the breaks takes the nearest
price".

The quantity is what the order takes of the item on all its lines (`orderQuantity`), so one line per
depot shares a break; the line's own quantity prices it when that is cheaper. A change to one line offers to re-price the others (`repriceOtherLines` on
`amendOrderLine`, `cancelOrderLine` and `addSalesOrderLines`; the previews list them as
`otherLines`). [departures.md](departures.md), "A price break is set by the item's whole quantity on
the order".

A break or band at $0 counts as no price at every step, so a price nobody filled in (a kit
piece's break, an imported $0) is never proposed as free; a $0 line has to be typed, and a first
order at $0 starts no price list.

Breaks and bands are read as they stood on the order date (`price_on`), and an amended line is
priced again at today's. An order entered before a price increase and shipped after it is raised by
"Increases on open orders", below. The line keeps where its price came from (`price_source`:
break, band or manual) and the increase it carries. Changing a line's price never changes the
price list or the spec (Q3).

A price given that equals one on file takes that source (`OrderPricing.given`), so `manual` means
a price nothing on file gives. An open line at one is marked **Price typed** on the order, and the
order book filters on it (`pageSalesOrders`' `priceFlags`), so somebody can go through them.
Whoever enters orders (`orders.edit`) may type a price or re-price from file, at entry and when
amending alike; while a new item's price for the line awaits approval, only someone who could
approve it (`prices.edit`) may change it.

Breaks and bands hold a price **per piece**, whatever the spec's price unit (a break's price is
its cost per 1,000 / 1,000 x the markup); an order or invoice line holds its price **per its
price unit**. So the price taken from a break or band is multiplied by the unit's `perValue`
(100 for HUN, 1,000 for THO), and for a lot unit (`perValue` 0) by the line's quantity, since a
lot price is one sum for the whole line. A break of 1,000 at 1.50 each orders as 1,500.00 per
1,000, or a 1,500.00 lot. A first order's price list starts at the break's own per-piece
figure; a typed price is divided back (by the quantity for a lot) and kept to 8 decimals, so a
repeat is charged what was typed: $87.65 per 1,000 is 0.08765 a piece, $1,000.00 for a lot of
7,500 is 0.13333333. Price-list screens show 3 decimals for an item priced each, and 5 for one
priced per 1,000 or a lot, and save a band nobody typed over as it was. The migration comment on
`spec_qty_breaks.price_each` ("per price unit") predates this and is wrong.

A line's quantity is in pieces, so an item, an order line and an invoice line are only kept
**each, per hundred, per 1,000 or as a lot**. An item can't be set to any other unit. The unit table
came from the old system with several codes for some units (EAC and EA; M2, SQM and SM) and with
cases, rolls, litres and metres down as quantities. Every list offers a unit once (`unitsOnce`), and
one that covers a single something else than a piece (CAS, ROL, LTR, MTR) is not offered for a
sale and is refused: a PO, a part or a supplier's price may still be in it. A tonne is one tonne and
an MSF one MSF, whatever the table's `perValue` says, as on a purchase. A price typed per area (MSF, ft², m²), weight or pallet on a manual invoice, an invoice amendment, or with
`createOrderFromSpec` is saved as the price per 1,000 pieces it comes to, from
the item's blank area, its weight (blank area x the board's lb per MSF) or its quantity per pallet;
a stock sheet's from its size. $50 per MSF of a 32 ft² sheet is $1,600.00 per 1,000. When the size,
weight or pallet quantity is not on file, or the line has no item, the unit is refused rather than
billed as pieces. A charge item's quantity is in its own unit (3 pallets at $45), so it is kept
each. `packages/domain/src/PriceUnit.ts`, `apps/server/src/sales/priceUnits.ts`; migration
`20270210033121_piece_price_units.sql` moved older rows to the piece unit they were valued at.

Prices are entered and worked out **to 3 decimals** (`roundLinePrice`; a lot price to the cent), on
orders, amendments, manual invoices, amended invoices and price credits. A price each shows all 3 ($1.500), a price per 1,000 or a lot
dollars and cents. An order made from a quote whose price has a fourth decimal (a minimum order, an
old letter's price) is the exception: it is billed at the price quoted, and shows it in full, on the
order and its invoice, so the line multiplies out. A later order of the item is at 3 decimals.

A line must be worth at least the minimum order value of the break its quantity falls in: the
highest at or below it, else the smallest (Q6). It is checked when the line is entered and again
when its quantity or price is amended; `acceptBelowMinimum` takes it anyway and the line keeps
the minimum and who accepted it. When a rolled-back line's price changes, it is no longer shown
as rolled back.

## A price below the quoted one

An order line may be typed below the price on file (a quoted break, a price list, the nearest
break), and never quietly (`OrderPriceCuts`; docs/departures.md, "A price below cost is asked
about"). "Below" is against the price the line would take by itself, and, amending, against the
line's own price too: typing the price it already has cuts nothing. Another price on file for the
item (a bigger quantity's break, the customer's list) was agreed, so taking it is no cut either.

- **Why.** `priceReason` on a new line, the amendment's `note` on an existing one. Without it the save is
  refused, naming the price on file. An order made by converting a quote is at the price the customer
  was quoted, so it is never asked.
- **Who hears.** Everyone who approves quotes (the named approvers, or every holder of
  `quotes.approve` while nobody is named), never whoever typed it: "Price cut. Line 1, ZZ100: $2.00
  to $1.60. Reason: …". The order lists it under **Prices below the quoted ones**.
- **Under the quotes' minimum margin** a cut needs what a quote there would: an approver's yes, unless
  whoever types it is one. Until then the line stays at the price on file, and the asked-for price
  waits on the order (`order_line_price_changes`, kind `cut`). Approving puts the line at it, as an
  amendment, by the same minimum order value rule; refusing leaves it. Either way whoever asked is
  told. A line with no cost has no margin to check, so its cut waits too. With approvals off, or a
  minimum of 0, no cut waits.
- A new price on the line, whatever it is, takes back a cut still waiting. So does cancelling it.

What an invoice's price is changed to after billing is not covered: that is the invoice's own
amendment, with its reason. `order-price-cuts.test.ts`.

## Increases on open orders

A customer price increase applies by the day goods ship (docs/departures.md, "Price increases apply
by ship date"). `OpenOrderIncreases` finds the open lines an approved increase still has to raise:
entered before it, priced above $0, with something left to ship and bill, for a customer it covers
and an item it raised a price of. What it leaves out never appears, and neither does a line already
at the new price or one kept at the old price.

The new price is worked out from the line's own, one increase at a time in date order:

| The line's price is | New price | On its own at despatch |
| --- | --- | --- |
| The break or band the increase changed (`file`) | The price it changed it to | Yes |
| From file, but file has moved since (`percent`) | Its price + the customer's % | Yes |
| Typed, or an earlier exception (`typed`) | Its price + the customer's % | No: raised from the list only |

Prices are compared and rounded per the line's price unit, and a US dollar order's in its own dollars
at the rate it was entered at.

- `listIncreaseOrderLines` lists them, for one increase or all in effect.
- `raiseOrderLinePrices` puts lines at the price they were shown at. It refuses before the effective
  date, and when a price has moved since the list was read.
- `keepOrderLinePrices` records an exception with a reason, as a roll-back does, from the approval on.
- `createDespatch` raises what is left before it bills (`OpenOrderIncreases.ship`), and the line keeps
  the price. A despatch dated before the increase the line carries bills the price before it.

The line shows the increase it carries and the price before it, so it can be rolled back like any
other.

## Orders in US dollars

A customer on US dollars (the account's currency) is ordered and invoiced in US dollars (gap
6.3; owner's decision 2026-12-18). RL One's breaks, costs and quotes are in Canadian dollars;
the rate that turns them into US dollars is the **US$ selling divisor** (`usdSell`, C$ per
US$) on Setup > Quoting rates. Staff set it by hand; it never follows the Bank of Canada rate
(`fxUSDCAD`), which only costs US$ board.

- **The order keeps its currency and rate.** A new order takes the account's currency and, for
  US dollars, the divisor of the day, or the quote's own divisor when the order comes from
  converting a quote (`sales_orders.currency_code`, `exchange_rate`). Both are
  fixed for the life of the order: lines added later, amendments, charges and freight use the
  order's rate, and changing the divisor or the account's currency changes no order already
  entered. Orders from before this (no rate) are left as they were.
- **Where a US$ price comes from**, in `OrderPricing.price`'s order: the customer's price list
  in US dollars, as it is; else the quote's US$ price when the line comes from a quote (its
  Canadian price ÷ the divisor); else the break or a Canadian dollar list ÷ the divisor. Each is
  rounded as the customer's copy of a quote rounds US$ unit prices (3 decimals), then fixed on the line. A typed price, charge or freight is taken as US dollars. The
  item's pallet price, the one-time charges of its quote that order entry offers and the
  minimum order value of a break are in Canadian dollars, and converted at the order's rate to
  the cent (`amountIn`); the line keeps an accepted minimum in US dollars. With a standard US$ pallet
  price set (quoting settings, `usdPalletPrice`), a line starts from that instead of the item's price
  converted; an item with no pallet charge, or free pallets, keeps that (`palletChargeIn`). The first
  order of an item starts the customer's price list in the order's currency.
- **The item page shows both prices.** For a US dollar customer each price break has its Canadian
  price and the US$ one, which `OrderPricing.price` works out for that quantity
  (`apps/server/src/specs/usdPrices.ts`), so it is what an order gets; the screen never converts.
- **Invoices follow the order.** A despatch's invoice carries the order's prices, currency and
  rate, with no re-conversion; lines of a US$ order and a C$ order cannot go on one shipment. A
  credit note keeps the invoice's currency and rate. A manual invoice naming an order is in the
  order's currency; one without is in the account's, at today's divisor.
- **Totals never mix currencies.** The dashboard, order book, invoice totals and morning numbers
  count in Canadian dollars, a US$ document at its own rate, and say so. The invoice CSV
  export carries each invoice's currency and rate.
- **Screens show both.** A US$ figure has its Canadian one beside it, at the order's rate, and a
  box for a US$ price has a linked C$ box ([ui.md](ui.md#money-in-another-currency)).
- Costs (`cost_price`, margins) stay in Canadian dollars. RL One sells only in Canadian and US
  dollars: an account on another currency is refused at ordering until its currency is changed.

The customer form sets the country to US when the province / state is a US state, refuses a
state with the wrong country, and suggests the tax code Setup > Tax by province has for the
customer's province or country.

## The last order and the increases since

A reorder can come years after the last one, so order entry and the item page show when the
customer last ordered the item and what it cost them (`lastOrderOf`, on `previewOrderLine`'s
`lastOrder` and `getSpec`'s): the order, its date, the version, the quantity and the price per
its unit. Under it, every customer increase that has taken effect since: approved increases for
that customer with an effective date after the last order's date and on or before the order
being entered (today on the item page), each at that customer's %, compounded, and the last
price raised by them, rounded once as a unit price, as a requote with the increase does. On a
line priced in the same unit, **Use $x** puts that price on the line (a typed price: the price
list is not changed). It is a reference, not the proposed price, which still comes from the
breaks and bands ("How a line is priced").

Order entry also says what went wrong with the item before (`itemHistoryOf`, on
`previewOrderLine`'s `itemHistory`), whatever the version, for the customer ordering: complaints
about an order or BOL with it, goods sent back damaged, wrong or faulty, and jobs that made it
again, newest first, five shown and all counted. A return linked to a complaint is told by the
complaint. Beside it are the notes on the item's last job that had any, where a correction for the
next run is written.

Only orders the spec's customer placed count, of any version, cancelled lines excepted.
Increases from before RL One are entered as **record-only** customer increases (docs/quoting.md,
"Price increases"): they change no price, since the prices already include them, but count
here. Staff without `prices.view` see the date, order and quantity, without prices or
increases.

## Order entry

Staff enter an order at `/orders/new`, from the order book, the customer's record or a spec page
(which fills in the customer and the first line). A new order starts with one empty line, ready to
type. "Add line" under an open order's lines opens the same editor there, on the order's page
(`entry/add-lines.tsx`), for as many lines as wanted; the old address, `/orders/$orderNo/add-lines`,
leads to it.

- **Customer.** The account's credit status, credit limit and cash account flag are shown and do
  not block. An account on stop is refused, as before. A pro forma account is told when the order
  must be paid for before it ships ("Prepayment" below). A prospect is converted first, with the
  checks and override of its record ("Convert to customer"); converting a quote with an order
  offers the same step (S3).
- **Delivery address.** The account's own or one of its delivery addresses. It decides which
  deliver-to prices apply. Changing the address of a saved order does not re-price its lines.
- **Ordered by.** Which of the customer's contacts placed it (`sales_orders.contact_id`),
  optional, on order entry and in "Edit order date, delivery and instructions". A converted quote's order
  takes the quote's contact. It prints on the acknowledgement, and is the order's contact for the
  proof of delivery email ([transport.md](transport.md)). Needs `contacts.view`.
- **Quotes.** The order's Details link the quotes behind it: the one that raised it, and the one
  each line's item version was last quoted on (the quotes its acknowledgement names).
- **The customer's PO as a file.** "Attach the customer's PO" keeps files on the form until the
  order is saved, then uploads them to its Files ([attachments.md](attachments.md)). The order
  stands when an upload fails: the next page says which file, and takes it again.
- **Instructions.** Each line can be marked **Exact quantity** (no over/under allowance),
  **Disposable pallets** and **V on flats** (a job line). All three print at the top of the job
  sheet, the first two on the acknowledgement, and disposable pallets on the BOL. The
  acknowledgement doesn't offer over/under on an exact quantity line.
- **Due dates.** **Required by**, at the top, is the due date of every line until staff type one on
  the line. It starts at the order date plus the sales lead time and follows the order date until
  staff pick a date. A line added to a saved order is due when its open lines are, if they share a
  date that hasn't passed (`shared-due-date.ts`), else today plus the lead time, and takes the
  order's customer PO. A date the plant is shut on gets a hint, "The plant is closed that day", and
  saves all the same (`ClosedDayHint`).
- **New item.** "New item" in the lines makes a pending spec for the customer without leaving
  the order, and opens it in a panel to set up and approve (`entry/new-items.tsx`). The order waits
  for it, or for a pending spec picked in the item box, and takes it as a line once it is approved,
  there or by someone else.
- **Free stock.** A line that would make an item with free stock says how many there are and offers
  to sell that instead (order type Sell from stock: no job, no board).
- **Lines.** Search covers the customer's approved and live specs that are not archived (Q5). A
  spec goes on an order once; several dates for one item are a call-off schedule on the line.
  Each line has its own due date, customer PO and works order (S1). A kit is ordered like any
  spec and raises its component jobs.
- **Board and buying.** A job line can carry a board required date, which Board to order and
  the board PO use as the date the board is wanted. With `purchasing.edit`, "Order the board
  now" raises the job's board PO with the order, from its Board to order proposal (the
  spec's supplier, the sheets the job needs, the supplier's price; a spec with a second
  component's blank orders that component's sheet too). A bought-in item can raise
  its supplier PO the same way ("Raise the supplier PO now"), from the cheapest supplier with a
  price on file. Either is refused, with the order, when there is nothing to buy it from.
- **Price.** `previewOrderLine` proposes the price and says where it came from ("How a line is
  priced"). It follows the quantity until staff type one of their own. What is on screen is what is saved: a price that
  matches one on file keeps its source, any other is "manual". Staff who may change prices
  (`prices.edit`) can roll an increase back on the line, with a reason.
- **Pallets.** Each line shows its price per pallet in the order's currency, with the item's own
  Canadian price and the rate beside it on a US$ order, or that it is the standard US$ price
  (`palletPriceFrom`), before anything is saved. With
  `prices.edit` it can be typed over (`NewOrderLineInput.palletPrice`), in the order's currency
  and never converted. On a saved order **Edit pallet price** on the Charges panel changes it for
  each open line. Both are for that order only: the item keeps its price.
- **Charges.** One-time charges, filled in from the quote's plates, dies and tooling on the
  spec's first order, and editable. A charge with amounts per quantity break is offered at the
  amount for the break the line's quantity falls in (below the first break, its price), and
  follows the quantity until staff type over it; one that charges nothing at that quantity is
  left off the order.
  On a saved order, charges bill with its despatch invoices, so `setOrderCharges` refuses a new
  or changed charge once no line is left to despatch (open and not make-only): it goes on a
  manual invoice. The edit sends the ids it started from (`basedOn`) and is refused if they
  changed meanwhile, so a charge a despatch has just invoiced is never put back to bill again.
- **Saving.** `enterSalesOrder` and `addSalesOrderLines` save everything or nothing;
  `OrderLineRefused` names the line at fault. The saved page links to the acknowledgement.

### A ship-to per line

A line goes where its order goes unless it has a ship-to of its own (`own_ship_to` and
`delivery_address_id` on `sales_order_lines`; null there is the account's own address). Everything
that asks where a line goes reads it through `LINE_SHIP_TO` (`shared/lineShipTo.ts`), never from the
order: delivery requirements, drafts, BOLs, trips, the delivery board and schedule, job sheets. A
BOL goes to one place, so lines for different places are refused on one BOL.

- A new line is priced as delivered to its own ship-to, with that address's deliver-to list, at the
  break for everything the order takes of the item.
  Changing the ship-to of a saved line does not re-price it, as for an order's address.
- Naming the order's own address is the same as naming none: the line follows the order.
- Moving the order moves only the lines that follow it. Moving a BOL's orders to its address
  (`moveOrdersToAddress`) moves a line with its own ship-to by itself.
- Changing the order's customer clears the lines' own ship-tos: they are the old customer's.
- The acknowledgement prints a line's own ship-to under it, and changing it marks the
  acknowledgement changed since sent.

### Repeating an order

"Repeat order" on an order opens order entry (`/orders/new?repeat=…&lines=1,3`) with the ticked
lines' items, quantities, order types, descriptions, ship-tos and instructions. Nothing is saved until the order
is entered, and it goes through `enterSalesOrder` like any other, so prices, minimums, versions and
credit are checked as they are today. The old price, PO, instructions, charges and call-offs are not
copied. A line whose item has no approved or live version is left out and named.

## Customer POs

Some customers want their PO on every order (`customers.po_required`). RL One warns, and does not
stop, when one is missing at order entry, when a quote is converted with an order, when an order
request is accepted and when goods ship. Where it stops is the invoice: `issueInvoices` refuses a
pending invoice whose customer requires a PO while any of its goods has none (`poMissing`), unless
`withoutPoReason` says why. The reason, who and when stay on the invoice (`po_waived_*`). Credit
notes are not checked.

**A PO that comes after shipping.** Saving it on the order offers to put it on the order's invoices
not issued yet (`updateSalesOrder`'s `updatePendingInvoices`): their header and this order's lines
on them, and shipped order lines, wherever they have no PO or the order's old one. A line or
invoice with another PO of its own keeps it. An issued invoice is amended instead.

**The same PO twice.** `listOrdersWithPo` finds the customer's other orders with the PO, ignoring
case and spaces around it, and cancelled orders. The screens show them as a warning with links; one
PO is sometimes two orders on purpose, so nothing is refused.

**Release references.** A line's delivery reference and its call-off schedule print on the
acknowledgement, with how many are still to be called off, and a changed schedule marks it changed since sent. The delivery reference is
copied onto the invoice line when it is raised (`invoice_lines.delivery_ref`); a call-off's own
reference is in that line's description.

## Price disputes

An order or a pending invoice can be put on hold for a price dispute, with a reason
(`setOrderPriceHold`, `orders.edit`; `setInvoicePriceHold`, `invoicing.edit`; a null reason clears
it). `issueInvoices` refuses an invoice that is on hold, or that bills an order on hold, until it is
cleared. Jobs and shipping carry on: the dispute is about the money. The invoice can still be
corrected with Edit. A credit note is never held, since it may be what settles the dispute.

## Prepayment

A customer on credit status **Pro forma** pays before its goods ship. `customers.prepay_orders` says
how many of its first orders: empty is every order, 2 is the first two (cancelled orders don't
count), after which orders ship on account without anyone changing the status. The definition is
`PREPAYMENT_DUE` in `apps/server/src/sales/prepayment.ts`, worked out each time, so changing the
status or the number holds or releases open orders at once. An account put on pro forma with no
number given takes `company_settings.prepay_orders_default` (Setup, Company; 2 unless changed), and
one that had a number keeps it. Changing the setting leaves customers as they are.

- **Order entry** says the next order can't ship until it is paid for. The order is still taken, and
  its jobs and board go ahead.
- **What is asked** (`order_payment_asked`): the deposits and invoices billed ahead on the order, less
  their credits, or the whole order with its charges and tax when none is billed. So a 50% deposit
  invoice is all that has to be paid before a deposit order ships.
- **Shipping.** `createDespatch`, whichever screen calls it, refuses an order until its payments come to
  what is asked (within 5 cents). Part of it leaves the order held as **Part paid**, and the order says
  what is short. A draft BOL can still be saved.
- **Recording the payment** (`recordOrderPayment`, `credit.override`): the day, amount and reference
  on the order. **Let it ship anyway** (`shipAnyway`, a note required) releases an order that is not all
  paid, and the payment keeps who let it go and why; so does 0 with a note. A payment is removed with a
  reason, and the order's History keeps it. It is a shipping release, not accounting: QuickBooks holds
  the money.
- **Cancelling** an order with a payment or an issued deposit says what is owed back, and to credit the
  deposit.
- A deposit's invoice, and any invoice of an order still to be paid for, is **Due on receipt**.
- **Orders waiting for payment** is counted under Waiting on you for those who can record it, and is
  a **Price check** filter in the order book.

## Changes that reach a job

Amending a line's quantity or due date, its instructions or its item voids the job sheet already
printed for its job and tells Production
([notifications.md](notifications.md#jobs-the-office-changes)). The amend dialog says when a
reprint will be needed.

**Cut to what has shipped.** A quantity brought down to what has shipped closes the line. The amend
dialog then offers to close its job, ticked (`closeJob`), by the rules of cancelling a line
(`closeLineJob`): cancelled when nothing was done on it, else completed as it stands, with the same
questions about stock it made and board on order. Left unticked, the job stays open.

### Goods made again

A customer return whose goods were scrapped and are to ship again (**Ship them again**) needs
making again. The return dialog offers the job with it, and the return's page after
(`makeReturnReplacements`): one job for each scrapped line, for what the order line still has to
ship at most, split from the line's own job so it ships on that line. It is linked to the return
(`works_orders.customer_return_line_id`), which can't be cancelled while the job stands. A kit or a
bought-in item gets none: its order line is open, and is bought or raised as before.

## The order date

The order date decides which prices on file an order is entered at; a price increase still applies by
ship date ([Increases on open orders](#increases-on-open-orders)). It can be corrected on the order until
any of it ships (`updateSalesOrder`'s `orderDate`), and is kept in History. The prices stay unless
**Re-price the lines** is ticked: then open lines take the prices on file at the new date, each
kept as an amendment. A price typed, rolled back or awaiting approval stays, and so does a lot
price. An order already billed can't be re-priced.

## Changing an order as a whole

`cancelSalesOrder` cancels every open line by the rules of `cancelOrderLine`, with one set of
answers (stock already made, board on order, the bought-in PO), all or none: a line that can't be
cancelled stops it and is named. Shipped lines stay, and the order is then complete.

`changeOrderCustomer` moves an open order to another customer while nothing on it has shipped, is on
a draft or has been invoiced, and no complaint names it. The new customer must be able to order, in the same currency, and
every item must be theirs or a stock item. A line at a price on file takes the new customer's (kept
as an amendment); one at a typed price keeps it, and so does one the new customer has no price for,
marked typed. The delivery address is the new customer's, Ordered by is cleared, the acknowledgement counts as
not sent, the order's status links stop working, and a price awaiting approval is withdrawn.

## Moved dates

The due date on an order line (or a call-off instalment) is the one everybody works to. When we
move it, the day first promised is kept beside it (`promised_on`), so on-time shipping is measured
against what the customer was told and not against the last date we gave ourselves.

- **Why it moved** is asked wherever a date is moved later: amending the line, rescheduling on
  Delivery requirements, **New due date** on a job, and a job's due date on the At risk panel
  (`ORDER_DATE_REASONS`, `packages/domain/src/OrderDates.ts`).
- **Who.** Whoever keeps orders (`orders.edit`), and whoever plans deliveries (`despatch.edit`:
  Production and Warehouse too). Those who don't keep orders always give a reason, and can't amend
  the line itself.
- **A new promise.** "Customer asked" and "Date was entered wrong" make the new date the
  promise: we did not miss the old one. Editing a line's call-off schedule does too, since the
  schedule is the customer's. Every other reason, and a move nobody explained, keeps the first
  promise. A date put back on or before the promise clears it.
- **Told the customer.** Each move records whether the customer knows. A line or job due later
  than promised says "Promised 03/02/27, now 03/09/27 · Board late" and "Customer not told", with
  **Mark told** (`recordCustomerTold`), until it ships. RL One sends the customer nothing itself.
- **Later than promised**, in the At risk panel (Dashboard and Planning), lists every open order
  line and call-off due later than promised, whether we make it, buy it in or ship it from stock:
  customers not told yet first, then soonest due (`MOVED_LINES`). It names whom to tell (the
  person who ordered; the phone and email need `contacts.view`), the **next step** and whose job
  it is (`setLateOrderStep`, kept per order line in `late_order_steps`; the order's History shows
  each change).
- **Will be late** and **Already late**, in the same panel, hold order lines without a job beside the
  jobs (`lateLines` in `BriefRepo`): each names the PO it waits for and when that is expected, or that
  it is made and not shipped.
- **On time** (Shipping history, the morning numbers and the line's own result) is the day the
  customer accepted the goods against the promise, and only once somebody recorded that they did: the
  delivery recorded, for a drop-ship the day its receipt says, or a signed copy (uploaded or on file),
  which counts for the ship date, as nobody gave another day. A carrier never tells us when it
  arrives, so its load counts for the ship date once that day has come, unless a delivery is recorded.
  Otherwise shipped and no more is **not delivered**: waiting for a trip, out on our truck, not
  collected, or dated ahead. It is neither early nor on time, and late once the promise has passed; so
  is a load brought back until it goes again. Refused is never on time. BOLs imported from the old
  system, which kept no deliveries, go by their ship date. One rule:
  `apps/server/src/despatch/onTime.ts`. The morning numbers, and the On-time shipping report behind
  them (`onTimeDeliveries.ts`), count a line or call-off once, at its last shipment, and also one late
  now and not all shipped; one not delivered counts once its promise has passed. The share over the
  shipped lines comes from that same query, for the list's dates, customer, order and items, so the
  three agree; the counts beside it are of rows, one a BOL. All three count up to today at most
  (`countedTo`): asked for a later last day, or none, they stop at today, and the screens say so. Asked for
  days that all lie ahead, none gives a percentage (`onTimeStarted`): only what is late now would count,
  as 0%. The screens say the dates haven't started yet, and the report still lists what is late. Lines
  late since before the first day and still not all shipped are carried over (`carriedOver`): they count
  against the days asked for and are named beside the figure, but alone they give no percentage
  (`onTimeRate`), or every month would open at 0%. "Late"
  work queues still go by the date now due.
- **Why** it is late or not delivered is said where the result shows, by the same rule
  (`WHY_NOT_ON_TIME` in `whyNotOnTime.ts`, in words by `notOnTimeText`): "Came back: Customer
  closed. Going again 01/04/27 on RT-103", "On no trip yet", "Not collected yet". The On-time
  shipping report gives the BOL that decided the line, and names it when it is not the row's own.
- Moves are kept in `order_date_changes`, one row a move. The migration that added it
  (`rush_promises_new_jobs`) took the promise of a line already moved later from its amendments,
  as its first due date, with no reason.

A line with call-offs is moved by instalment on Delivery requirements; its job page offers no
**New due date**. Code: `apps/server/src/sales/dateMoves.ts`,
`apps/web/src/components/orders/new-date.tsx`.

## Rush

**Rush** marks an order line that goes before others. It is kept once, on the order line, so its
job, a kit's component jobs, the plan, the tablets, the job sheet and the delivery board always
agree; a job with no order line (stock, a sample) keeps its own. Staff set it on order entry, on
the line's details, or on the job (**More** → **Mark as rush**, which sets the line). It orders
nothing by itself: planners still decide the run order. It is not the delivery board's own Rush
tag, which staff put on a card for the truck ([transport.md](transport.md)).

## Following orders

A rep stars the orders they care about and follows each from the customer's PO to delivery, and
narrows the order, production and despatch lists to one rep's customers.

**A star is watching.** There is one record of who follows what, `record_watches`
([notifications.md](notifications.md#watching)). On an order, order line, job or delivery the star
watches the sales order the row belongs to (a kit's component job, the kit's order), so one star
follows the order everywhere; a job made for stock has no order and stars itself. A job someone
watches from its own page shows a star too, and taking the star off a row stops whatever it is
followed through. Lists read every star in one call, `listStars`, whatever they show
(`apps/web/src/components/watching/stars.tsx`).

**A rep is a person** once an admin links them to a rep code in their preferences (Setup › Users and
roles, `staff_preferences.rep_code`); nobody is by default. An order has no rep of its own: it is its
customer's (`customers.rep_code`), as it stands now, so moving a customer to another rep moves its
open orders too.

**The filters** are the same on every list (`FollowFilters` in the domain, `followFilters` in
`apps/server/src/shared/`): `repCode`, `myCustomers` (the signed-in user's rep) and `starredOnly`.
The server applies them, so paging and CSV exports follow. In the address they are `?rep=` (a code,
or `mine`, which means whoever opens the link) and `?starred=true`. Whoever may see a list may narrow
it; no list shows anything more for it. The figures above a list stay for everyone, as they do for
its other filters. The planning board has neither filter: its loads only mean something whole.

**"Orders I'm following"** (`listFollowedLines`, `FollowedLineRepo`) is a dashboard panel with a row
per order line followed through its order, its job or its item, or every line of the user's own
customers. Its six steps are PO received, materials, production, ready to ship, shipped, delivered.

- A line nothing has shipped of is at the stage "Orders by stage" would put it at: both read
  `UNSHIPPED_LINE_STAGE` (`apps/server/src/summaries/lineStageSql.ts`), and a test checks an order
  counts at its furthest-behind followed line. An order that has shipped something counts as part
  shipped there, while each of its lines here says where it is.
- **PO received** is the customer's PO number being on the order, so it can come after later steps.
- **Delivered** is when every BOL of the line was delivered: the driver recorded it (short and
  damaged count, refused and not delivered do not), or its signed proof of delivery is in. One
  known only by its proof counts as delivered the day it left, because proofs are often filed later.
- A delivered line stays 7 days (`FOLLOWED_LINE_DAYS`). With no delivery recorded, it goes 7 days
  after it shipped, or carrier and pick-up orders would stay for good.
