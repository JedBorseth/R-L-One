# Sales order types

Order types the owner asked for in the go-live questionnaire (S6, 2026-12-14) beyond a plain
order line. Multi-component orders (kits) are described with their own work.

## Call-offs

A call-off schedule splits an order line into planned instalments: each has a delivery date,
a quantity and the customer's call-off (release) reference. A blanket order is an order line
for the whole agreed quantity with a schedule; the customer calls off instalments against it.

OrderlineBOX keeps the same thing as delivery slots on a line (`PCKt001es`: date, quantity,
identifier), switched off at RL Packaging (`calloffsused = N`). Its works order is for the
line's whole quantity, whatever the slots say.

**Production makes the whole quantity up front.** The line keeps one works order (numbered
order x 100 + line, as every job) for its full quantity, due on the line's due date. Finished
stock is booked to the job's pallets, which are held for that line, and each instalment takes
its quantity from them when it is despatched. This is what OrderlineBOX does, it keeps one job
per line (job sheets, planning, costs and pallet labels all assume that), and it matches how
RL Packaging holds stock for a customer: pallets allocated to the customer's job. If a
customer wants runs made per instalment instead, enter each run as its own order line.

Rules (`CallOffRepo`, `DespatchService`):

- Staff enter and amend the whole schedule at once (`setCallOffs`, the order screen's
  "Call-off schedules" panel). Instalments are numbered 1, 2, 3 in date order. Together they
  may not exceed the line's quantity; the rest is the **unscheduled** balance, not yet called
  off. The line's quantity cannot be cut below its schedule.
- An instalment's **despatched** quantity is the sum of the despatch lines that name it on
  despatch notes not cancelled; cancelling a despatch gives the quantity back. An instalment
  cannot be cut below what it has despatched, or removed once anything has.
- The despatch due list (`listDespatchableLines`) shows a line with a schedule as one row per
  instalment still to deliver, on the instalment's date, for its outstanding quantity (capped
  at the line's). The unscheduled balance does not appear until it is scheduled.
- Each despatch line names the instalment it delivers (`callOffId`; by default the earliest
  outstanding one), so each instalment is despatched, and invoiced, on its own. The invoice
  line reads "… (call-off REF)" so the customer can match it to the call-off.
- The line's **remaining** balance is its quantity less everything despatched against it.
  The line closes as any line does: when everything is despatched, or a despatch closes it.

## Deliver-to prices

A deliver-to price is a customer price list for one of the customer's delivery addresses
(`customer_prices.delivery_address_id`). It has the same bands, history and live flag as the
customer's default list (the one with no address), and is edited the same way: from Customer
prices and the customer's Prices tab ("Deliver-to price…" on a list), or from the delivery
address card ("Prices").

OrderlineBOX has the same screen (`PCKt001dd`, deliver-to prices per address and break),
unused at RL Packaging.

Pricing an order line keeps the quantity-breaks-first rule (go-live Q2):

1. A price typed on the line wins.
2. Converting a quote or ordering from a spec (`createOrderFromSpec`) takes the spec's
   quoted break for that exact quantity.
3. Otherwise (and for every repeat line, `addOrderLine`) the customer's bands: the live
   deliver-to list of the order's delivery address if it has a band at or below the quantity,
   else the default list.

A customer price increase raises every live list of the customers it covers, deliver-to lists
included, and undo puts them back.
