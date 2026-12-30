# Tests

A test earns its place by failing when somebody breaks the app. The suite was purged on
2026-12-24 with that rule; this page keeps it that way.

## Don't write these

- A test that can't fail: no assertion, or one about its own fixture, a mock, or a helper in
  `test/`.
- One that repeats the compiler: a constant equals its literal, a group has 14 RPCs, a seeded row
  is what the migration says.
- One that tests Effect, Schema, React, TanStack, Playwright or Postgres.
- One that checks something removed is still gone. Delete the old test with the feature. "Hidden
  from the shop floor" is a live rule and does belong.
- A second copy. A rule is proved once, at the lowest level that can prove it: `packages/domain`,
  then `apps/server`. A browser test shows that the screen sends and shows the right things; it
  does not call an RPC at the end to check the rule again. A connector (MCP) tool that only passes
  its arguments on needs no test of the RPC behind it.

## Browser tests that don't flake

- Find a row by a whole generated code, never by a short fixed one: a search for `T1` also found a
  random `ZZT1YALE`.
- Other tests run at the same time on the same database. Don't assert a total, a first row or a
  company-wide setting that another test can change.
- End a drag with `drop` (`apps/e2e/tests/drag.ts`): dnd-kit ignores clicks for 50 ms after one.
- Wait for one picker to close before opening the next (`invoice-helpers.ts`): a list still fading
  out can take the focus back and close the new one.
- A table leaves out columns that don't fit, and another test's long row can take the room. Set a
  wide viewport before reading a column on the right.
- `pnpm e2e` runs against a production build of the website ([ci.md](ci.md)), so waits sized for a
  cold dev server are not needed.

## Server tests that don't flake

Test files run at the same time on one database.

- Compare a count over the whole database before and after a change with `inSnapshot`
  (`support.ts`), which sees no other file's records come and go.
- A search for a number also finds longer numbers that contain it (30510401 for 10401).
- Price a quote's board by hand (`msfOverride`) before comparing its workings: a board no book
  lists is explained by naming every price book on file.
- A test that changes every row of a table takes them all before it holds anything else
  (`holdItems` in `pallet-charge.suite.ts`), or it deadlocks with a file changing one.
- A `rolledBack` test that changes the transport settings and makes documents starts with
  `takeNumbers` (`support.ts`), for the same reason.

## Good tests

These have each caught a real mistake in the product: they failed in CI or in an agent's local
run between 2026-12-11 and 2026-12-24, and the product was changed to make them pass. Don't delete or
weaken one unless the behaviour itself goes.

**`apps/e2e/tests/board-prices.spec.ts`**

- creates a book, edits and pastes prices, restores a version and deactivates it

**`apps/e2e/tests/booking-rules.spec.ts`**

- issues board before booking, books with an operator and reason, and closes out

**`apps/e2e/tests/collection-trips.spec.ts`**

- zones and colours the schedule, and a driver collects on the phone

**`apps/e2e/tests/command-actions.spec.ts`**

- opens every other create form over the current page

**`apps/e2e/tests/customer-prices.spec.ts`**

- edits prices from the customer's record

**`apps/e2e/tests/dashboard-back.spec.ts`**

- the breadcrumb leads back to the dashboard tab the user was on

**`apps/e2e/tests/deliver-to-prices.spec.ts`**

- sets a deliver-to price from the price list and edits it from the address
- sets and approves a deliver-to price from its margins (PCKt015a)

**`apps/e2e/tests/despatch-drafts.spec.ts`**

- saves a draft note, lists it as not confirmed, prints it and confirms it

**`apps/e2e/tests/despatch-parity.spec.ts`**

- lists shipping history line by line, late ones flagged, by value or weight
- reschedules delivery requirements and notes an order from the list

**`apps/e2e/tests/dialogs-fit-screen.spec.ts`**

- dialogs, side sheets and the command menu do not scroll sideways

**`apps/e2e/tests/job-lifecycle.spec.ts`**

- edits a booking, returns board to stock and edits the job

**`apps/e2e/tests/job-sheets.spec.ts`**

- a long job sheet still prints on one page

**`apps/e2e/tests/machines.spec.ts`**

- adds a machine, changes it and retires it

**`apps/e2e/tests/order-entry.spec.ts`**

- prices a per-1,000 item's line per 1,000, worth the same in dollars

**`apps/e2e/tests/order-lines.spec.ts`**

- amends a line's quantity and date, moving its job and re-pricing it

**`apps/e2e/tests/order-reports.spec.ts`**

- the PO order book takes acknowledgements and expected values; PO reports export

**`apps/e2e/tests/outwork.spec.ts`**

- sends one step of a job to a supplier, and books its hand work by crew

**`apps/e2e/tests/price-increases.spec.ts`**

- an approved increase prices new orders, and a line can be rolled back to the old price

**`apps/e2e/tests/production-stock.spec.ts`**

- lists a finished job to book to stock, prompts for it, and books uneven pallets

**`apps/e2e/tests/production.spec.ts`**

- lists outstanding jobs and opens one

**`apps/e2e/tests/purchasing-parity.spec.ts`**

- enters a back-to-back order and its PO together, then sees it on the collection schedule

**`apps/e2e/tests/queues.spec.ts`**

- the dashboard leads to the orders waiting for an acknowledgement

**`apps/e2e/tests/quote-layout.spec.ts`**

- a slotted box quote fits a 1440 × 900 screen in compact view

**`apps/e2e/tests/quote-pallet-charge.spec.ts`**

- plates and a die can be quoted to be confirmed, and converting asks for the amount

**`apps/e2e/tests/quote-partitions.spec.ts`**

- lays whole partitions on one sheet and bundles them on a pallet

**`apps/e2e/tests/quote-print-together.spec.ts`**

- ticks quotes on the quotes list and prints one customer's together

**`apps/e2e/tests/quotes-access.spec.ts`**

- read-only staff see a quote's overview, without prices or edit buttons

**`apps/e2e/tests/quotes-list.spec.ts`**

- + opens a quote's other prices under the same columns, without opening the quote
- a margin under the minimum at any quantity is flagged on the closed row
- the list has no cap: it loads as you scroll, and search, sort and export cover every quote

**`apps/e2e/tests/quoting-rates.spec.ts`**

- the rate cards fit a phone screen

**`apps/e2e/tests/record-links.spec.ts`**

- the delivery schedule links each line's job, item and customer

**`apps/e2e/tests/rep-orders.spec.ts`**

- a sales rep sees their own orders and where production has got to, and everyone's

**`apps/e2e/tests/samples.spec.ts`**

- changes a pending sample request and shows the item's reference and size
- makes a requested sample on a job of its own, and nothing goes into stock

**`apps/e2e/tests/sheet-sizes.spec.ts`**

- a box with die-cut hand holes runs on its blank, with no trim
- works out the press sheet from the die, suggests an order sheet and checks it

**`apps/e2e/tests/sign-in.spec.ts`**

- redirects to sign-in when a cached session expires on an RPC

**`apps/e2e/tests/specs.spec.ts`**

- shows stock on hand and lists only items with stock when asked
- the approval queue shows each item's blank size

**`apps/e2e/tests/supplier-invoices.spec.ts`**

- allocates a supplier invoice to part of a receipt with a delivery charge, then posts it

**`apps/e2e/tests/tooling-po.spec.ts`**

- raises a tooling PO for a die to order and receives it into the register

**`apps/e2e/tests/transport-planning.spec.ts`**

- keeps a truck's registration, tail lift and stacking

**`apps/server/test/access.test.ts`**

- disables a user, ending their sessions, and enables them again
- grants and revokes roles, logging each change
- keeps at least one active admin

**`apps/server/test/attachments.test.ts`**

- accepts only known kinds of file, not empty, not too big, and what they say
- checks the record kind's permissions
- keeps content in storage, and deletes it from there 30 days after the row
- keeps each record's files apart, on every kind of record
- uploads, lists, downloads, renames, notes and deletes a file on a customer

**`apps/server/test/despatch-drafts.test.ts`**

- drafts without moving stock, then confirms with the despatch's checks

**`apps/server/test/finance.test.ts`**

- amends an issued invoice with a reason and keeps the history

**`apps/server/test/job-close-out.test.ts`**

- issues the extra board a job used and books what was made on paper

**`apps/server/test/live-changes.test.ts`**

- hears about every table, apart from the ones it says it ignores

**`apps/server/test/order-entry.test.ts`**

- adds lines and charges to an open order
- proposes the quoted break for a first order and the bands for a repeat (Q2)
- refuses prospects and accounts on stop
- rolls a price increase back on entry, with the reason
- warns below the minimum order value and takes the line once accepted (Q6)

**`apps/server/test/orderline-import.test.ts`**

- a dry run reports the load and leaves nothing behind
- loads a snapshot that reads back through the RPCs, and loads again unchanged
- moves every number series past the numbers it imports
- reads the archive stages and checks the load against OrderlineBOX's reports

**`apps/server/test/quoting-quotes.test.ts`**

- a draft's number follows its customer; sent, won and lost quotes keep theirs
- lists quotes by status, type, customer, author, date and search
- needs an approver's approval before the quote reaches the customer
- raises a second follow-up later, lists those due, and closes both

**`apps/server/test/search.test.ts`**

- finds an invoice for several orders by each one's number and PO

**`apps/server/test/spec-costing.test.ts`**

- costs a spec made without a quote on the box quote engine

**`apps/server/test/tooling-purchase-orders.test.ts`**

- a job shows its die to order, then on order
- a replacement renews the die it names; plates carry their colours
- a won quote's die goes on Tooling to order, a tooling PO buys it and receiving puts it in the register and on the item
- refuses what a tooling line cannot be

**`apps/server/test/transport-setup.test.ts`**

- keeps drivers, and trucks with their spots, weight and usual driver

**`apps/web/test/command-search.test.ts`**

- puts Production first for “produ”, then the other production screens in menu order

**`apps/web/test/mcp-despatch.test.ts`**

- plan a trip: truck, driver, stops, order lines and the call-ahead

**`apps/web/test/mcp-estimating.test.ts`**

- list the samples waiting for an answer, and record one

**`apps/web/test/mcp-orders.test.ts`**

- leave a started job alone only when told to
- replace a line's whole call-off schedule

**`apps/web/test/mcp-purchasing.test.ts`**

- list a damaged delivery's follow-up and clear it for good
- move a line's due date and nothing else, unless the order is locked

**`apps/web/test/wording.test.ts`**

- no screen, message, connector tool or help page reintroduces it

**`packages/domain/test/quoting/lamination.test.ts`**

- routes both pieces, then the laminator, and orders both blanks

**`apps/e2e/tests/quote-to-invoice.spec.ts`**

- takes a new job from quote to issued invoice on screen
