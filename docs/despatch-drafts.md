# Draft despatch notes, the balance list, trip despatch and drop-ship

What RL One builds for the old system's Draft Despatch (`PCKt027`), Confirm Draft Despatch
(`PCKt028`), Balance List (`PCKt031`), the trip despatch of Despatch By Customer (`PCKt009`)
and back-to-back despatches (`PCKt018b`/`bc`/`bd`). Where it works differently from
the old system, [departures.md](departures.md) says why.

## Draft despatch notes

On the Shipping screen, "Save as draft" in the Create BOL dialog saves the lines, quantities,
pallets, date, carrier, notes, delivery terms and carrier's details as a **draft note** (D1, D2, …) instead of
shipping them. Nothing moves: the stock stays on its pallets and no invoice is raised. The
draft gets the same checks as a despatch where they don't depend on stock (customer on stop,
open lines of the customer, one delivery address, the over/under allowance, drop-ship). The
Create BOL dialog also refuses more than is in stock, for a draft as for a BOL; the delivery
board's **Print BOL** makes a draft ahead of stock.

The draft's page (`/despatches/drafts/<n>`) prints the **draft note** for the warehouse to
pick and load: one letter page with a column to write in what was loaded. "Confirm
despatch…" takes what was actually loaded (quantities, pallets, lines left behind) and the
despatch date, then makes the BOL and its invoice with every check `createDespatch` makes;
the draft records the BOL it became. A draft not wanted is cancelled with a reason. Open
drafts are listed on the Shipping screen's "Draft notes" tab.

An order line (or one call-off instalment) is on one open draft at a time.

### The pick list

The note names the pallets to fetch: number, location and quantity, in walking order (by
location in the order Setup lists them, then pallet number). *Which* pallets is another rule:
the line's job pallets first, then free pallets of the part, those bought for the line before
the oldest, and those named on another open draft's printed list last.

Printing keeps the pallets (`draft_despatch_picks`), so what the picker carries and what
confirming takes are the same however the stock moves in between; a pallet used up since is made
up from the rest. Confirming shows them under each line, each with the quantity that went: change
one for a short pick, or open **other pallets** and say which went instead. The stock leaves the
pallets named, where they stand. Create BOL shows and takes them the same way.

Printing a draft note from its print page records when and by whom (`printed_at`,
`printed_by`; `markDraftDespatchPrinted`); the draft's page shows it. The delivery board's
**Print BOL** makes and prints drafts from the board ([transport.md](transport.md), "Delivery
board").

## Delivery requirements report types

Delivery requirements (`SOPe017`) has the old system's report types: all requirements, "despatch
note not printed" (rows on no open draft) and "despatch not confirmed" (rows on an open
draft, with the draft's number in the Draft note column).

## Balance list

Delivery and invoicing > Balance list (`/despatch/balance-list`) takes a customer, a delivery
address (or all) and a due-by date and lists their open order lines due by then, stock or not.
Tick the lines, adjust each one's despatch quantity, and print: one page with the quantity
required, what goes, and the balance still owed. Nothing is saved.

## Despatching a trip's drops

Each order line planned on a trip has a **Ship** button, on the trip's card and on the delivery
schedule and board. It opens the Create BOL dialog over the view, first listing the customer's
lines for the same address with those planned on that trip ticked. The Shipping screen can also
be opened on a trip's lines for one customer (`/despatch?trip=<n>&customer=<code>`). The BOL
made there, or a draft confirmed from there, goes on the trip as its last stop; the trip must
still be planned and the despatch go on our own truck.

## Drop-ship back-to-back lines

An order line bought on a back-to-back PO that delivers to the customer (`deliver_to =
customer`) is listed as ready to despatch even with no stock, marked "Back-to-back PO <n>".
In the Create BOL dialog its "Direct" tick (on by default when nothing is in stock) ships it
straight from the supplier: no stock is taken, and the BOL and invoice are raised as usual.
The PO line is received or completed on the PO as before.

Code: `packages/domain/src/Despatch.ts`, `apps/server/src/despatch/DraftDespatches.ts`,
`DespatchService.ts`, `apps/web/src/routes/_staff/despatches/drafts/`,
`apps/web/src/routes/_staff/despatch/balance-list.tsx`, migration
`20270101010000_draft_despatches.sql`.
