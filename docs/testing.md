# Tests

A test earns its place by failing when somebody breaks the app. The suite was purged with that
rule on 2026-12-24 and again on 2026-12-30; this page keeps it that way.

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

## The shape of a test

A server test (`apps/server/test/support.ts`):

```ts
suite("complaints", (it) => {
  it("closes one only with an outcome", function* () {
    const { complaintNo } = yield* rpc.createComplaint({ customerCode: yield* fixtures.customer() });
    yield* rpc.closeComplaint({ complaintNo }).pipe(refusedAs("InvalidState", "outcome"));
    expect(yield* sql`SELECT 1 FROM complaints WHERE closed_at IS NULL`).toHaveLength(1);
  });
});
```

- `suite` gives the file every RPC's handlers, `layer(testLayer(X))` only the ones in `X`. Its `it` takes
  the generator itself. `it.rolledBack` runs a test in a transaction that is undone, `it.within(f)`
  inside anything else, such as `inSnapshot` or a file's own `withSettings`.
- `rpc` calls any RPC as `testUser`; `.pipe(as(someone))` and `.pipe(asRoles(["sales"]))` as somebody
  else. `refusedAs` expects a refusal with this tag, saying this. `sql` reads and sets up the database, and a
  statement that fails fails the test.

A browser test (`apps/e2e/tests/fixtures.ts`) starts signed in as staff, and asks for `rpc` to set up
through the server: `await rpc.createCustomer({ … })` knows the payload and the answer. `rpcOf(request)`
calls as whoever that request is signed in as, and `test.use({ storageState: SIGNED_OUT })` starts
signed out. An `expect` on the page waits up to 30 seconds.
It reads as what is special here, what is done and what is expected. The rest is already written, so
look here before writing a set-up or a locator of your own:

| In `apps/e2e/tests` | For |
| --- | --- |
| `fixtures.ts` | `rpc`; `pageAs(["sales"])`, a page signed in with those roles; `newTruck`, `newTruckAndDriver` |
| `records.ts` | Customers, approved items, orders (`orderedItem`), stock, board and mills; `closeWith(dialog, "Save")`, the press that ends a dialog |
| `jobs.ts`, `print-helpers.ts` | Jobs to run, plan, book and print; machines and operators |
| `shipping-helpers.ts`, `transport-helpers.ts`, `invoice-helpers.ts` | Shipments, trips, invoices and credit notes |
| `quotes-helpers.ts` | Price books, quotes of a customer's (`customerQuote`), what is typed on a quote, and its prices read back; `markSent`, `openConvert` |
| `buying-records.ts` | Suppliers, stock sheets, parts and locations; purchase orders raised and received; `openPo`, `openReceipt`, `openStock` |
| `screen.ts` | What every screen has: `press`, `choose`, `fillIn`, `openDialog`, `pickAction`, `says`, `rowWith`, `panelNamed`, `savedFile` |
| `plan-board.ts`, `tablet.ts`, `customer-helpers.ts`, `pickers.ts`, `drag.ts` | The planning board, the shop floor's tablet, a customer's page, pickers, dragging |
| `dates.ts`, `pdf-text.ts`, `lost-answer.ts` | The plant's dates, what a PDF prints, answers that never arrive |

A builder makes records of its own each time, and takes only what its callers vary. A value a check
depends on stays in the test, even when it is the builder's own.

## Browser tests that don't flake

- Find a row by a whole generated code, never by a short fixed one: a search for `T1` also found a
  random `ZZT1YALE`.
- Other tests run at the same time on the same database. Don't assert a total, a first row or a
  company-wide setting that another test can change.
- End a drag with `drop` (`apps/e2e/tests/drag.ts`): dnd-kit ignores clicks for 50 ms after one.
- Wait for one picker to close before opening the next (`invoice-helpers.ts`): a list still fading
  out can take the focus back and close the new one.
- Escape is lost on a dialog, sheet or form that opened as another dialog or the ⌘K menu closed:
  until the closing one has left the page it takes the key and does nothing with it. Click the
  new one's Close button (`call-offs.spec.ts`), or wait for the old one to leave the page first
  (`command-menu.ts` finds the menu's input in the page, because a modal form hides the closing
  menu from `getByRole`).
- A test presses a key a few milliseconds after the screen changes, sooner than React hands a
  new handler to the library holding the old one. A handler such a library keeps (Radix's Escape
  and click-outside) reads what it needs from a ref, not from the render it was made in
  (`useDirtyGuard` in `confirm.tsx`: Escape used to close a credit note a button had just filled).
- A row that names one record can name others too: a code also shows where a setting says "The
  default (code)". Find the row by its exact code cell (`charge-items.spec.ts`).
- A table leaves out columns that don't fit, and another test's long row can take the room. Set a
  wide viewport before reading a column on the right.
- A popup taller than the room above or below its button runs off the screen, and a button off
  the screen can't be clicked: the test times out with no step named. Playwright centres what it
  scrolls to, which leaves a popup the least room. Fix the popup, not the test: cap its height
  and let it scroll (`planned-date-picker.tsx`).
- Click once, then wait for what it opens. A click tried again after a second can't land once a
  slow dialog has opened over the button, so the retry is what fails. After following a link,
  wait for the new page's heading first: the page being left can have a button of the same name.
- `pnpm e2e` runs against a production build of the website ([ci.md](ci.md)), so waits sized for a
  cold dev server are not needed.

## Server tests that don't flake

Test files run at the same time on one database. Locally every run gets a new, empty one
(`tools/test-database.ts`), as CI does: tests never clean up, and on a database kept from run to
run the lists grew until tests that read one passed their five seconds.

- Compare a count over the whole database before and after a change with `inSnapshot`
  (`support.ts`), which sees no other file's records come and go.
- Alerts to a role (a floor problem to managers, a return to accounts) reach every user who holds
  it, other files' test users included. Give a test's watcher a role nothing is sent to, or read
  only the notices about the test's own record.
- Two pallet types with the same description are one size, and an import's test retires one of
  them: `fixtures.referenceCode` gives each its own description.
- A search for a number also finds longer numbers that contain it (30510401 for 10401).
- Price a quote's board by hand (`msfOverride`) before comparing its workings: a board no book
  lists is explained by naming every price book on file.
- A test that changes every row of a table takes them all before it holds anything else
  (`holdItems` in `pallet-charge.suite.ts`), or it deadlocks with a file changing one.
- A `rolledBack` test that changes the transport settings and makes documents starts with
  `takeNumbers` (`support.ts`), for the same reason.

## Good tests

These have each caught a real mistake in the product: they failed in CI or in an agent's local
run between 2026-12-11 and 2026-12-30, and the product was changed to make them pass. Don't delete or
weaken one unless the behaviour itself goes.

**`apps/e2e/tests/board-decisions.spec.ts`**

- shows stock sheets promised to another job, and orders the second component with the first

**`apps/e2e/tests/board-prices.spec.ts`**

- creates a book, edits and pastes prices, restores a version and deactivates it

**`apps/e2e/tests/board-stock-reorder.spec.ts`**

- re-orders a stock sheet with its usage, price breaks and the supplier's minimum

**`apps/e2e/tests/board-to-order.spec.ts`**

- proposes a job's board with hints and raises the PO the buyer confirms
- holds free sheets of a job's own size for it instead of buying them again

**`apps/e2e/tests/booking-rules.spec.ts`**

- issues board before booking, books with an operator and reason, and frees the overs

**`apps/e2e/tests/booking-warnings.spec.ts`**

- the booking dialog warns that the job sheet is not printed, and books it

**`apps/e2e/tests/call-offs.spec.ts`**

- completing a short job keeps its stock for the call-offs still to ship

**`apps/e2e/tests/change-history.spec.ts`**

- shows who changed a customer, and the field before and after

**`apps/e2e/tests/chipboard-rolls.spec.ts`**

- orders a won partition's rolls in one action and receives them by weight

**`apps/e2e/tests/collection-trips.spec.ts`**

- zones and colours the schedule, and a driver collects on the phone

**`apps/e2e/tests/command-actions.spec.ts`**

- opens every other create form over the current page

**`apps/e2e/tests/comments.spec.ts`**

- comments on a record, mentions someone, and they are notified and reply

**`apps/e2e/tests/customer-prices.spec.ts`**

- edits prices from the customer's record

**`apps/e2e/tests/customer-setup.spec.ts`**

- adds a customer with its tax code and currency, and makes its PO required

**`apps/e2e/tests/customers.spec.ts`**

- lists where a customer is, finds it by street or city, and says it is on stop
- edits a customer and adds a contact
- flags an account as a cash account for export
- filters customers by their analysis codes

**`apps/e2e/tests/dashboard-back.spec.ts`**

- the breadcrumb leads back to the dashboard tab the user was on

**`apps/e2e/tests/deliver-to-prices.spec.ts`**

- sets a deliver-to price from the price list and edits it from the address
- sets and approves a deliver-to price from its margins (PCKt015a)

**`apps/e2e/tests/delivery-schedule-customer-ref.spec.ts`**

- the delivery schedule shows what the customer calls the item, on screen, paper and CSV

**`apps/e2e/tests/despatch-corrections.spec.ts`**

- adds and corrects an order's charges without adding a line

**`apps/e2e/tests/despatch-delivery.spec.ts`**

- ships over the order quantity up to the over/under allowance, no further

**`apps/e2e/tests/despatch-drafts.spec.ts`**

- saves a draft note, lists it as not confirmed, prints it and confirms it

**`apps/e2e/tests/despatch-note.spec.ts`**

- prints a BOL with both addresses, the pallets and signatures
- prints a blind BOL without RL Packaging's details, and keeps it blind

**`apps/e2e/tests/despatch-parity.spec.ts`**

- reschedules delivery requirements and notes an order from the list
- lists shipping history line by line, late ones flagged, by value or weight

**`apps/e2e/tests/dialogs-fit-screen.spec.ts`**

- dialogs, side sheets and the command menu do not scroll sideways

**`apps/e2e/tests/driver-mode.spec.ts`**

- a driver sees their stops on a phone and signs for deliveries, even offline

**`apps/e2e/tests/exports.spec.ts`**

- a staff list downloads the rows it shows as CSV

**`apps/e2e/tests/invoices.spec.ts`**

- names each tax code on a manual invoice and warns about one with no rate

**`apps/e2e/tests/invoicing-forms.spec.ts`**

- a print range reads a number with a comma, and says when it can't read one

**`apps/e2e/tests/item-numbers.spec.ts`**

- a customer's letters start its quote and item numbers

**`apps/e2e/tests/job-lifecycle.spec.ts`**

- edits a booking, returns board to stock and edits the job

**`apps/e2e/tests/job-sheets.spec.ts`**

- prints a job sheet in inches and millimetres and records the print
- a two-piece box draws one piece and makes two for each box
- a second component's blank and its sheets print on the job sheet
- a die-cut, printed job says so in its title and names its die, plate and where they are kept
- a long job sheet still prints on one page

**`apps/e2e/tests/kits.spec.ts`**

- buys a kit's bought-in part on a purchase order the buyer confirms
- amending a kit line changes its components and keeps it on the history

**`apps/e2e/tests/list-paging.spec.ts`**

- a list loads more rows as you scroll, and searches, sorts and exports on the server

**`apps/e2e/tests/machines.spec.ts`**

- adds a machine, changes it and retires it

**`apps/e2e/tests/navigation.spec.ts`**

- long sidebar names show in full, on one line where they fit

**`apps/e2e/tests/order-desk.spec.ts`**

- sales find a typed price in the order book and re-price the line from file

**`apps/e2e/tests/order-entry.spec.ts`**

- adds lines and a charge to an open order in place, and edits its details
- prices a per-1,000 item's line per 1,000, worth the same in dollars

**`apps/e2e/tests/order-lines.spec.ts`**

- amends a line's quantity and date, moving its job and re-pricing it

**`apps/e2e/tests/order-reports.spec.ts`**

- outstanding order reports print and export, with routing and customer totals
- the PO order book takes acknowledgements and expected values; PO reports export

**`apps/e2e/tests/orders-access.spec.ts`**

- read-only staff see an order without prices or edit controls

**`apps/e2e/tests/outwork.spec.ts`**

- sends one step of a job to a supplier, and books its hand work by crew

**`apps/e2e/tests/price-dates.spec.ts`**

- new board prices wait for their date, and show whose margin they take down
- a supplier price change dated ahead waits, and can be cancelled

**`apps/e2e/tests/price-increases.spec.ts`**

- a supplier increase raises a price book and undo puts it back
- board prices shows a supplier increase applied after navigating in the app
- an approved increase prices new orders, and a line can be rolled back to the old price
- an item's breaks carry a minimum order value
- a supplier increase raises only the grades picked, rounded up to the dollar

**`apps/e2e/tests/production-reports.spec.ts`**

- the production report lists today's booking and downloads it as CSV
- production efficiency sets standard time against time booked
- production valuation values crew hours at the machine's labour rate

**`apps/e2e/tests/production-stock.spec.ts`**

- lists a finished job to book to stock, prompts for it, and books uneven pallets
- raises a job for stock from Production
- issues board, books stock off a finished job and prints its labels

**`apps/e2e/tests/production.spec.ts`**

- lists outstanding jobs and opens one

**`apps/e2e/tests/purchasing-access.spec.ts`**

- read-only staff see purchase orders and stock without edit buttons or costs

**`apps/e2e/tests/purchasing-gaps.spec.ts`**

- prints a PO, marks it sent and shows who raised it
- cancelling or amending an order line offers to change its board PO

**`apps/e2e/tests/purchasing-parity.spec.ts`**

- enters a back-to-back order and its PO together, then sees it on the collection schedule

**`apps/e2e/tests/queues.spec.ts`**

- the dashboard leads to the orders waiting for an acknowledgement

**`apps/e2e/tests/quote-conversion.spec.ts`**

- a custom quote's print, pallet and tooling go on its item, and its job to Board decisions

**`apps/e2e/tests/quote-crm.spec.ts`**

- an item's potential value shows on the item, the item list and the customer

**`apps/e2e/tests/quote-customer-copy.spec.ts`**

- the customer's copy carries bill to, ship to, refs, and the chosen breaks per M

**`apps/e2e/tests/quote-exchange-rates.spec.ts`**

- a quote prices at its own exchange rates and keeps them when Setup's change

**`apps/e2e/tests/quote-layout.spec.ts`**

- a slotted box quote fits a 1440 × 900 screen in compact view

**`apps/e2e/tests/quote-pallet-charge.spec.ts`**

- plates and a die can be quoted to be confirmed, and converting asks for the amount

**`apps/e2e/tests/quote-partitions.spec.ts`**

- lays whole partitions on one sheet and bundles them on a pallet

**`apps/e2e/tests/quote-print-together.spec.ts`**

- ticks quotes on the quotes list and prints one customer's together

**`apps/e2e/tests/quote-to-invoice.spec.ts`**

- takes a new job from quote to issued invoice on screen

**`apps/e2e/tests/quotes-access.spec.ts`**

- read-only staff see a quote's overview, without prices or edit buttons

**`apps/e2e/tests/quotes-batch-print.spec.ts`**

- prints several of a customer's quotes on one copy and marks them sent together

**`apps/e2e/tests/quotes-list.spec.ts`**

- + opens a quote's other prices under the same columns, without opening the quote
- a margin under the minimum at any quantity is flagged on the closed row
- the list has no cap: it loads as you scroll, and search, sort and export cover every quote

**`apps/e2e/tests/quoting-rates.spec.ts`**

- the rate cards fit a phone screen

**`apps/e2e/tests/record-links.spec.ts`**

- the delivery schedule links each line's job, item and customer

**`apps/e2e/tests/record-tabs.spec.ts`**

- on a phone the row of tabs scrolls sideways

**`apps/e2e/tests/rep-orders.spec.ts`**

- a sales rep sees their own orders and where production has got to, and everyone's

**`apps/e2e/tests/roll-stock.spec.ts`**

- sets up a roll grade, orders a full truck and shows the rolls in stock

**`apps/e2e/tests/rush-and-moved-dates.spec.ts`**

- a job marked rush shows it on its order, the plan and its job sheet

**`apps/e2e/tests/samples.spec.ts`**

- changes a pending sample request and shows the item's reference and size
- makes a requested sample on a job of its own, and nothing goes into stock

**`apps/e2e/tests/sheet-sizes.spec.ts`**

- works out the press sheet from the die, suggests an order sheet and checks it
- a box with die-cut hand holes runs on its blank, with no trim

**`apps/e2e/tests/shipping-form.spec.ts`**

- says what is wrong in view, and stays open until the shipment is saved

**`apps/e2e/tests/shop-floor-loading.spec.ts`**

- prints and exports a machine's outstanding jobs, overdue ones included
- prints pallet labels ahead of production, with the customer's or the company's address

**`apps/e2e/tests/sign-in.spec.ts`**

- redirects to sign-in when a cached session expires on an RPC

**`apps/e2e/tests/specs.spec.ts`**

- shows stock on hand and lists only items with stock when asked
- the approval queue shows each item's blank size

**`apps/e2e/tests/stock-reports.spec.ts`**

- runs the stock reports, prints and exports CSV

**`apps/e2e/tests/styles-costing.spec.ts`**

- costs an item made without a quote on the quote engine

**`apps/e2e/tests/supplier-invoices.spec.ts`**

- returns goods to the supplier from the receipt, and the PO line is expected again
- allocates a supplier invoice to part of a receipt with a delivery charge, then posts it

**`apps/e2e/tests/suppliers.spec.ts`**

- creates a supplier, opens it and edits it

**`apps/e2e/tests/tooling-files.spec.ts`**

- die types: the die form offers 66" Rotary and Pioneer, and a type added, renamed, moved and retired on Setup

**`apps/e2e/tests/tooling-po.spec.ts`**

- raises a tooling PO for a die to order and receives it into the register
- creates a PO from one row with its supplier on file, and opens a blank tooling PO

**`apps/e2e/tests/typed-dates.spec.ts`**

- an order's date typed short, a key at a time, is the date meant
- a PO line's half-typed due date stops the save, and a past one is asked about
- a BOL's ship date in the wrong year is asked about
- a report's short dates are the nearest ones

**`apps/e2e/tests/transport-planning.spec.ts`**

- keeps a truck's registration, tail lift and stacking

**`apps/server/test/access.test.ts`**

- grants and revokes roles, logging each change
- keeps at least one active admin

**`apps/server/test/attachments.test.ts`**

- uploads, lists, downloads, renames, notes and deletes a file on a customer
- keeps each record's files apart, on every kind of record
- accepts only known kinds of file, not empty, not too big, and what they say
- checks the record kind's permissions
- keeps content in storage, and deletes it from there 30 days after the row

**`apps/server/test/despatch-drafts.test.ts`**

- drafts without moving stock, then confirms with the despatch's checks

**`apps/server/test/finance.test.ts`**

- amends an issued invoice with a reason and keeps the history

**`apps/server/test/job-close-out.test.ts`**

- issues the extra board a job used and books what was made on paper

**`apps/server/test/live-changes.test.ts`**

- hears about every table, apart from the ones it says it ignores

**`apps/server/test/order-entry.test.ts`**

- refuses prospects and accounts on stop
- proposes the quoted break for a first order and the bands for a repeat (Q2)
- rolls a price increase back on entry, with the reason
- warns below the minimum order value and takes the line once accepted (Q6)
- adds lines and charges to an open order

**`apps/server/test/orderline-import.test.ts`**

- loads a snapshot that reads back through the RPCs, and loads again unchanged
- moves every number series past the numbers it imports
- a dry run reports the load and leaves nothing behind
- reads the archive stages and checks the load against OrderlineBOX's reports

**`apps/server/test/quoting-quotes.test.ts`**

- lists quotes by status, type, customer, author, date and search
- a draft's number follows its customer; sent, won and lost quotes keep theirs
- needs an approver's approval before the quote reaches the customer
- raises a second follow-up later, lists those due, and closes both

**`apps/server/test/search.test.ts`**

- finds an invoice for several orders by each one's number and PO

**`apps/server/test/spec-costing.test.ts`**

- costs a spec made without a quote on the box quote engine

**`apps/server/test/tooling-purchase-orders.test.ts`**

- a won quote's die goes on Tooling to order, a tooling PO buys it and receiving puts it in the register and on the item
- a replacement renews the die it names; plates carry their colours
- refuses what a tooling line cannot be
- a job shows its die to order, then on order

**`apps/server/test/transport-setup.test.ts`**

- keeps drivers, and trucks with their spots, weight and usual driver

**`apps/web/test/catch-up.test.ts`**

- that does not exist is an answer, not a failure to retry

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

- move a line's due date and nothing else, unless the order is locked
- list a damaged delivery's follow-up and clear it for good

**`apps/web/test/wording.test.ts`**

- no screen, message, connector tool or help page reintroduces it

**`packages/domain/test/quoting/lamination.test.ts`**

- routes both pieces, then the laminator, and orders both blanks
