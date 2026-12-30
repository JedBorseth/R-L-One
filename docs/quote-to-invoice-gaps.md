# Quote to invoice: what is missing

What stops RL Packaging running one job from quote to a shipped, invoiced order using only RL
One's screens, and what has to be built. Checked on 2026-12-15 against `main` at `b0e8156`.

`data/parity.json` tracks the old system's program by program. This page follows one job through
the app instead, so it shows where the steps do not join up.

## Status, 2026-12-15

**The whole chain now runs on screen.** `apps/e2e/tests/quote-to-invoice.spec.ts` takes one new
job from a new customer and quote through conversion, board PO, goods in, issue, bookings,
stock, despatch and an issued invoice, with clicks and typing only. Setup a company does once
(machines, quoting rates, board grades, a tax code) is made behind the scenes.

Fixed by these pull requests:

| PR | Gaps |
| --- | --- |
| #85 job lifecycle | 4.2, 4.4, 4.5, 4.6, 4.7 (by Reopen), 3.9, 5.7 (on the job page), `completeOperation` |
| #86 spec editor | 2.1, and with it 1.3 |
| #87 purchasing | 3.1, 3.2, 3.3, 3.5, 3.6, 3.7 (board lines), stock board on a manual PO (3.4 in part) |
| #88 customer setup | 2.2, 2.3, 2.7 |
| #90 production list, stock, tablet | 4.3, 4.9, 4.10, 5.3, 5.4 (a reason is asked for), 5.5, 5.6 |
| #91 despatch and invoice | 5.1, 5.2, 2.4, 6.2, 6.4, 6.6, 6.8, and the on-stop warning before despatch |
| #94 queues | the dashboard queues, 4.1, 4.8, 2.6, 3.8, credit status on the ready-to-ship list (6.7 in part) |
| #95 quote conversion | 1.1, 1.2, 1.6, 1.8, 2.5 |
| kits and pieces at conversion | 1.4, 1.5 (with the laminated inner sleeve's board on the item, the job sheet and Board to order) |
| the whole-chain test | sales order lines link to their job; the invoice sheet shows the full Bill to address |
| #171 spec fields | every spec field is shown on the spec page and set on its edit sheet: delivery address, contact, classification, price unit, trims, the ordered sheet and scores |
| what is on order when a line or job changes | 3.9 for cancelled jobs (board freed, board on order cancelled or kept); 3.7 for back-to-back lines and in one action (amend and cancel change the PO line as confirmed, never one received on or locked); 5.6 for kit assembly |
| customer returns | 5.10: a return on the BOL restocks (new labelled pallets at the despatched cost) or scraps each line, can reopen the order lines, and raises or links its credit note |
| orders in US dollars | 6.3: a customer on US dollars is ordered and invoiced in US dollars. Each order keeps its currency and the US$ selling divisor of the day it was entered (Setup > Quoting rates, `usdSell`); its lines, charges, freight, invoices and credit notes stay at that rate ([sales.md](sales.md), "Orders in US dollars"). The customer form sets the country to US for a US state and suggests the zero-rated export tax code. |
| paged staff lists | these lists no longer stop at 500 rows: the order book, customers, specs, purchase orders and despatch history page on the server as you scroll, with search, filters and sort on the server; outstanding PO lines, lines ready to ship and the stock screen's part list load every page. The Production list (4.3) already paged on the server. |
| stock board | the rest of 3.4: Inventory > Board inventory lists the stock sheet sizes due a re-order and raises their board POs |

Still open:

- **Waiting on the owner:** QuickBooks (6.1, decision 1), freight (1.7, 6.5), and the behaviour chosen for make-only lines (6.6, to check against the old system).
- **Not built yet:** balances and statements (6.7).

The tables below are the findings as they were checked on the day; the status above says which
are closed.

## The short version

**A job that starts as a quote cannot be run properly today.** The screens let you get to an
invoice, but production and purchasing get nothing to work with:

1. Converting a quote drops the board, so the job never shows on Board to order. It can also
   drop the route, so the job never shows on Planning.
2. No screen can edit or approve a spec, so nobody can put that right.

A job whose spec is already complete (imported from the old system, for example) does get all
the way through. Three things still get in the way there:

- **Almost nothing can be undone**: not a despatch, a receipt, a board issue, a booking or a
  completed job.
- **Customer setup is incomplete**: no screen sets a customer's tax code or adds a delivery
  address. A new customer's invoice has no tax on it and gives no warning.
- **Nobody is told when it is their turn**: there is no queue for most hand-offs.

Much of this is screen work. 22 server actions have no button. Six are covered by other
screens or can wait; the other 16 are real holes, marked **server ready** below.

## How this was checked

- One slotted box was taken from New quote to a draft invoice on screen, with made-up data.
- One job with a complete spec was taken from Board to order through goods in, issue, booking
  and stock on screen.
- Ten of the eleven quote types were converted and the resulting specs compared. Wraps were
  not tried.
- The code behind every step was read.

Items marked **(seen)** happened in the running app. The rest come from reading the code. Live
and staging data were not looked at.

**Stops the job** means it cannot be finished on screen, or staff are stuck. **Hurts** means
wrong data, or work done outside the app.

## 1. Quote to won

Works: pricing, approval, the customer's copy, recording that it was sent, requotes, lost
reasons, and converting a prospect to a customer.

| # | Level | What happens | What to build |
| --- | --- | --- | --- |
| 1.1 | **Stops the job** | **The board is lost on conversion (seen, all ten types).** It becomes text in the job notes. Style, pallet, bundle, joint, print colours and die number are not set either. | Carry the quote's board, sheet layout, style, packing, print and die onto the spec. Ask for anything missing in the convert box. |
| 1.2 | **Stops the job** | **The route is lost when quoting rates have no machine set (seen).** The steps become notes and nothing warns you. | Set the machines on Setup > Quoting rates (no code needed). Add a warning in the convert box when a step has no machine. |
| 1.3 | **Stops the job** | **Converting without an order leaves a spec nobody can approve.** "Also raise a sales order" starts unticked. Estimating cannot see that box at all. The quote cannot be converted twice, so the only way on is to requote. | Approve on the spec page (2.1). |
| 1.4 | **Stops the job** | A quoted kit has labour but no components. They can only be added while its spec is unapproved, and then the spec cannot be approved. | Components on the kit quote or in the convert box. **Done:** the convert box asks for the kit's components (items or bought-in parts, how many a kit) and an order needs them; the kit is ordered, its components made or proposed, and assembled. A kit converted without an order takes its components on the item page and is then approved ([quoting.md](quoting.md), "Kits and pieces"). |
| 1.5 | Hurts | Laminated, partition and custom quotes with several pieces keep only the first or outer piece. The rest is text. | A spec per piece, or specs that hold several pieces. **Done:** a partition's long and short pieces and a custom quote's board lines each become an item with its blank, sheet, board and cutting steps, and the product a kit of them, so each piece's job is on Board to order and prints its own job sheet. A laminated box keeps one item, and its inner sleeve gets the board quoted for it. Board to order proposes the outer's board and the sleeve's, each on its own line. |
| 1.6 | Hurts | The requirements page and internal notes stay on the quote. The spec names the quote but does not link to it. | Carry or link them to the spec and the job. |
| 1.7 | Hurts | Freight on a box quote shows on the quote screen only, never on the customer's copy or the order. Custom quotes call it "per delivery", but the order bills it once. | One freight rule from quote to invoice (6.5). |
| 1.8 | Hurts | There is no quote type for a bought-in product. Converting one raises a job to make it. | A bought-in choice at conversion. |

## 2. Spec and sales order

Works: entering an order for an approved spec, repeat orders, amending and cancelling lines,
call-offs and the acknowledgement.

| # | Level | What happens | What to build |
| --- | --- | --- | --- |
| 2.1 | **Stops the job** | **Specs are read-only.** They cannot be created, approved, edited, given a new version, or have their route, price breaks or charges changed. Copied specs start unapproved and stay that way. | A spec editor with Approve and New version. **Server ready** (7 actions). |
| 2.2 | **Stops the job** | **Delivery addresses cannot be added or changed.** A customer with a new site cannot be shipped to it. Blind notes need a named address too. | Add and edit on the customer, and from order entry. **Server ready**. |
| 2.3 | **Stops the job** | **A customer's tax code and currency cannot be set (seen).** With no code the invoice has 0% tax and no warning. This is not in the parity tracker. | Both fields on the customer, plus a stop or warning when an invoice has no tax code. The server accepts both fields. |
| 2.4 | Hurts | Order charges (plates, dies, freight) cannot be corrected, or added without adding a line. | Edit charges on the order. **Server ready**. |
| 2.5 | Hurts | Converting a quote ignores the customer's default delivery address. | Address and credit status in the convert box. |
| 2.6 | Hurts | Nothing shows orders waiting for an acknowledgement, or that an order changed after its acknowledgement went out. | A filter on the order book and a "changed since sent" flag. |
| 2.7 | Hurts | Nothing asks for a missing customer PO at order entry, so it can be missing on the invoice. | A warning at order entry, or a "PO required" flag per customer. |

## 3. Board, purchasing and goods in

Works: Board to order for complete specs, kit parts, outwork POs, chipboard rolls, and receiving
board straight onto its job (seen).

| # | Level | What happens | What to build |
| --- | --- | --- | --- |
| 3.1 | **Stops the job** | **A job with no board on its spec is not on Board to order (seen).** The page can say every job has its board when one does not. | Fixed by 1.1 and 2.1. Also list "jobs with no board on the spec". |
| 3.2 | **Stops the job** | **Board, roll and back-to-back PO lines cannot be changed or cancelled.** Only sundry and stocked-product lines have the buttons. Some error messages tell staff to cancel them. | The same line buttons on every PO, and cancel the whole PO. **Server ready** for lines. |
| 3.3 | **Stops the job** | **No second board order.** Once a job has any board ordered, issued or held, it leaves Board to order, even if it is short. | Show needed less covered, and allow a top-up. |
| 3.4 | **Stops the job** | **Jobs cut from stock sheets stop when the sheets run out.** They are never proposed, and New PO offers no stock board. | A stock board PO and a shortage list. Partly waits on decision 5. |
| 3.5 | **Stops the job** | **A PO cannot be printed or marked sent.** | A printable PO with a sent record, like the quote's. |
| 3.6 | Hurts | A wrong receipt cannot be undone. On outwork it also completes the job step. | Cancel a receipt. New server work. |
| 3.7 | Hurts | Cancelling an order line leaves its board PO live. Changing the quantity does not change the PO. | Offer to cancel or change the PO line at the same time. |
| 3.8 | Hurts | Bought-in order lines have no buying queue. Someone has to remember. | Add them to the buyer's "to order" list, with supplier and price filled in. |
| 3.9 | Hurts | Leftover board stays locked to a finished job. Someone has to free it pallet by pallet before another job can use it. | Free it when the job is closed out. |

## 4. Planning and the shop floor

Works: planning by machine and day, suggested dates, job sheets, setup, run and downtime
timers, booking, and cost so far (seen in part).

| # | Level | What happens | What to build |
| --- | --- | --- | --- |
| 4.1 | **Stops the job** | **A job with no route is invisible to planning (seen).** Steps can be added by hand on each job, but the spec keeps the gap, so every repeat has it too. | Fixed by 1.2 and 2.1. Also list "jobs with no route". |
| 4.2 | **Stops the job** | **Completing a job before its board is issued locks it (seen).** It then refuses board and stock, and nothing reopens it. | A check before completing, and Reopen job. New server work. |
| 4.3 | **Stops the job** at go-live | **The Production list loads 500 jobs, oldest first, finished ones included.** Past 500, new jobs drop off the list, its search and Print all. | Load outstanding jobs by default, with paging and search on the server. |
| 4.4 | Hurts | A wrong booking cannot be corrected once the timer is stopped. | Edit booking. **Server ready**, but it must also recheck whether the job is complete. |
| 4.5 | Hurts | A wrong board issue cannot be returned. | Return to stock. **Server ready**. |
| 4.6 | Hurts | A job's quantity, date and notes cannot be changed on the job, though the order screen tells staff to do that once work has started. | Edit job. **Server ready**. |
| 4.7 | Hurts | Reaching the planned quantity completes the job, so later overs cannot be booked. | Reopen job (4.2). |
| 4.8 | Hurts | The planner and the tablet cannot see whether board is ordered, late or in. | A board status on planning cards, the job and the tablet. |
| 4.9 | Hurts | The tablet cannot issue board, book to stock, or print labels. Someone finishes every job on the office screens. | Those three actions on the tablet. |
| 4.10 | Hurts | There are no jobs for stock, so finished stock cannot be replenished. | New stock job. **Server ready**, but it values the goods at zero. |

## 5. Finished stock to the truck

Works: pallets with labels, the ready-to-ship list, part shipments, call-offs, the despatch note
and proof of delivery.

| # | Level | What happens | What to build |
| --- | --- | --- | --- |
| 5.1 | **Stops the job** | **A despatch cannot be cancelled.** A wrong one has to be invoiced, then credited, and the stock and order stay wrong. | A Cancel button with a reason. **Server ready**, after 5.2. |
| 5.2 | **Stops the job** | **Bug in that cancel action (seen).** Ship 600 of 1,000, then 400, and cancel the first. The line stays complete at 400, and the other 600 can never ship. | Reopen the line whenever anything is left to ship. |
| 5.3 | Hurts | **Finished but not in stock: the job vanishes (seen).** After the last booking it is not on the default Production list, Planning, Despatch or the dashboard. | A "to book to stock" list, and a prompt after the last booking. |
| 5.4 | Hurts | Goods can go to stock with no board issued and nothing booked, if the spec has no board (seen: 500 boxes at the quoted cost). More can go in than was made. | Warn, or ask for a reason. |
| 5.5 | Hurts | A stock receipt cannot be reversed. | Reverse a receipt. New server work. |
| 5.6 | Hurts | Pallets can only split evenly: 1,000 at 300 a pallet becomes 4 of 250, so labels are wrong. | Enter each pallet's quantity. The server accepts it. |
| 5.7 | Hurts | After shipping in full, the job can still show as in progress on Production and Planning (seen). | Offer to complete the job when its order ships in full. |
| 5.8 | Hurts | No delivery planning: no trucks, drivers, loads or pick list. Haulier is free text. | Built, following rl-erp ([transport.md](transport.md)). Delivery terms, trucks and drivers, trips with the load planner, and driver mode with signed proof of delivery are done, and each trip prints a pick list and a drop list. Decision 4 answered. |
| 5.9 | Hurts | Drop-ship from a supplier has to be received into stock we never had, then despatched. | Deliver-to-customer on the PO, and a supplier-shipped despatch. Done: a back-to-back PO can be set to deliver to the customer, and its line despatches direct, with no stock ([despatch-drafts.md](despatch-drafts.md)). |
| 5.10 | Hurts | Returned goods are only a tick on the credit note. Stock and the order do not change. | A return that restocks or scraps, and can reopen the line. |

## 6. Invoice to QuickBooks

Works: the invoice is raised with the despatch, with its charges and terms (seen). Issuing in
batches, manual invoices, credit notes and marking as posted are built.

| # | Level | What happens | What to build |
| --- | --- | --- | --- |
| 6.1 | Hurts | Every invoice is typed into QuickBooks again. There is no export. | An export or a direct link. See decision 1. |
| 6.2 | Hurts | An invoice cannot be changed before it is issued. A wrong price needs a credit and a manual invoice. | Edit price, PO, tax and notes while it is pending. |
| 6.3 | Hurts | Customers on US dollars are billed the Canadian number as US dollars. Quotes price in Canadian only. | A currency and rate on the order. **Done:** the order takes the customer's currency and the US$ selling divisor of the day; US$ prices come from the customer's US$ price list, else the quote's US$ price, else the Canadian price ÷ the divisor, and are fixed on the line ([sales.md](sales.md), "Orders in US dollars"). |
| 6.4 | Hurts | One despatch for several orders gives an invoice with no PO and no order number. | PO and order number on each line. |
| 6.5 | Hurts | Freight is never added automatically. **Built, off:** Setup > Freight can work a freight line out from the delivery code, the zone of the delivery post code or a cost per pallet, for accounts that tick Apply Delivery Charge; the shipper sees it on the despatch and can change or remove it ([transport.md](transport.md), "Freight"). It stays off until decision 2. | Pick the method. See decision 2. |
| 6.6 | Hurts | "Make only" order lines, described as made without invoicing, are invoiced when shipped. | Ship them without an invoice line. |
| 6.7 | Hurts | No balance, statement or ageing. Only "on stop" blocks a shipment, and the shipper finds out after pressing the button. | Show credit status on the despatch list. Balances wait on decision 1. |
| 6.8 | Hurts | The invoice has no due date or pay-to details. The despatch note has no RL Packaging address. | Add them from Setup > Company. |

## Across every step

- **No queues.** The dashboard covers late orders and jobs, low stock, customers on stop and
  invoices to post. It leaves out quotes and specs to approve, orders to acknowledge, board to
  order, late POs, board in but not issued, jobs to book to stock, lines ready to ship and
  missing proofs of delivery.
- **No files.** Done: customers, quotes, specs, sales orders, jobs, purchase orders, suppliers
  and despatches each have a Files panel where staff upload, open, download, rename, note and
  delete artwork, drawings, customer POs, photos and PDFs, up to 90 MB each, kept in a
  Cloudflare R2 bucket like the proof of delivery ([attachments.md](attachments.md)).
- **No record of changes.** Documents show who created them, not who changed them. This matters
  more once specs, bookings and invoices can be edited. (Now covered: every change to customers,
  suppliers, specs, quotes, orders, jobs and bookings, POs, despatches, invoices, stock and setup
  is recorded with who, when and each field before and after, and shows under **History** on
  the record's page; see [change-history.md](change-history.md).)
- **No test of the whole chain.** The browser tests set up approved specs and routes behind the
  scenes, which is why they pass while the steps do not join up. (Now covered by
  `quote-to-invoice.spec.ts`; see Status.)

## What to build, in order

Each step can ship on its own.

1. **Make a quote produce a job that can be made.** 1.1, 1.2, 1.3 and 2.1. Nothing after this
   can be tried properly until it is done.
2. **Make a new customer shippable and taxed.** 2.2 and 2.3.
3. **Let the buyer finish.** 3.1 to 3.5.
4. **Let people fix mistakes.** 5.1 and 5.2, 4.2, 4.4 to 4.7, 3.6, 5.5, 2.4 and 6.2.
5. **Show whose turn it is.** 4.8, 5.3, 5.7, 3.8, 2.6 and the dashboard queues.
6. **Get the money right.** 6.1, 6.3 to 6.6, 1.7, 3.7 and 5.10.
7. **The rest.** Kits and multi-piece specs (1.4, 1.5) move up if you sell many of them. The
   Production list (4.3) must be fixed before the old system's jobs are imported.

Start step 1 with one browser test that goes from a new quote to an issued invoice using only
buttons. It fails today, and each step gets it further.

## Decisions needed from the owner

1. **QuickBooks** (A3, A4): what should RL One send, and should it read balances back?
2. **Freight** (A14, D3): when is it charged, and how is it worked out? RL One can do each of
   the old system's ways, or use its zone rate card, off until you pick one
   ([transport.md](transport.md), "The owner's choice"). The rate card already proposes freight on
   quotes and orders once its zones have rates (decided 2026-12-30, docs/departures.md).
3. **US dollars**: answered 2026-12-18: yes. Customers on US dollars are ordered and invoiced in
   US dollars at the manual US$ selling divisor, fixed when the line is entered.
4. **Deliveries**: answered 2026-12-15: build trucks, trips and driver mode, following rl-erp ([transport.md](transport.md)).
5. **Stock board** (U3, U4): answered 2026-12-14: stock sheets are re-ordered, and board
   bought for a job is reserved for it.
6. **Spec approval**: who may approve a spec? Today the server allows anyone in Sales or
   Estimating.
7. **Cancelling a despatch**: who may do it? Today the server allows whoever ships
   (`despatch.edit`: Order desk, Production / Planning, Warehouse / Shipping, managers and
   admins), but not Accounts.
8. **Tax by province**: decided 2026-12-30, on Setup > Tax by province (docs/departures.md, "Tax
   codes come from a table by province").

The codes are questions in the go-live questionnaire.

## Where the details are

| Area | Code |
| --- | --- |
| Conversion (1.1 to 1.5, 2.5) | `apps/server/src/quoting/ConvertQuote.ts` |
| Machines for quote steps (1.2) | `machineCode` in `packages/domain/src/quoting/types/`, set on Setup > Quoting rates |
| Spec page (2.1) | `apps/web/src/routes/_staff/specs/$specNo.tsx`; statuses in `apps/server/src/specs/SpecRepo.ts` |
| Tax on an invoice (2.3) | `InvoiceStore.taxRate`; `apps/web/src/components/customers/edit-customer-dialog.tsx` |
| What Board to order lists (3.1, 3.3, 3.4) | `apps/server/src/purchasing/BoardPurchasing.ts` |
| PO line buttons (3.2) | `entersLines` in `apps/web/src/components/purchasing/po-line-dialog.tsx` |
| Completing a job (4.2, 4.7) | `WorksOrderRepo.ts` and `jobCompletion.ts` in `apps/server/src/production/` |
| Production list (4.3) | `apps/web/src/rpc/production.ts`; `WorksOrderRepo.list` |
| Cancelling a despatch (5.1, 5.2) | `DespatchService.cancel` |
| Invoice header and currency (6.3, 6.4) | `DespatchService.create`; the order's currency and rate in `apps/server/src/sales/currency.ts` |
| Dashboard queues | `attentionItems` in `apps/web/src/routes/_staff/index.tsx` |

Server actions with no screen:

- **Real holes (16):** `cancelDespatch`, `completeOperation`, `correctBooking`,
  `createDeliveryAddress`, `createSpec`, `createStockWorksOrder`, `raiseSpecVersion`,
  `reverseMaterialIssue`, `setOrderCharges`, `setSpecCharges`, `setSpecQtyBreaks`,
  `setSpecRoute`, `setSpecStatus`, `updateDeliveryAddress`, `updateSpecVersion`,
  `updateWorksOrder`.
- **Covered elsewhere or can wait (6):** `addOrderLine`, `cancelWorksOrder`,
  `createOrderFromSpec`, `getTooling`, `renameCustomer`, `renameSupplier`.
