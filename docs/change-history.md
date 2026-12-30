# Record of changes

Every business record keeps a history: who changed it, when, and what each field was before and
after. Customers, suppliers, specs, quotes, sales orders, jobs, purchase orders, despatches, invoices,
goods receipts, supplier invoices, customer returns, collection trips, complaints and quote requests show it under **History**
(a tab of the page). A delivery trip, a CRM task and a return to a supplier have no page: a
paperclip on their card or row opens their files and history (`RecordSheetButton`). A stock part
has a **History** button at the top, as do a supplier quote request and a price increase, and a
die or plate has one in its Files window. It lists the
newest first, with their lines and
other child rows (a sales order's lines, a customer's contacts, a spec's versions, breaks and
route) in the same list, and the [files and comments](#files-and-comments) on it.

What Setup screens and shared boards set belongs to no one record: their **History** button lists
every change made there ([Setup screens](#setup-screens-and-shared-boards)).

## How it works

1. **Triggers write it.** An `AFTER INSERT OR UPDATE OR DELETE` row trigger on each recorded
   table writes a row to `change_history`
   (`apps/server/migrations/20270102200000_change_history.sql`). Every write path is covered:
   RPC handlers, the importer, the seed, and SQL run by hand.
2. **The server names the user.** The `Authentication` middleware runs every call that saves
   (`isSave` in `packages/domain/src/RpcPermissions.ts`: anything needing more than an area's
   `view`, plus the few writes in `WRITES_ON_READ_PERMISSION`, less the lookups in
   `READS_ON_WRITE_PERMISSION`) in one transaction that starts with
   `set_config('rlone.user_id', <auth_user id>, true)`. The setting lasts for that transaction
   only, so it never leaks to the next call on a pooled (Hyperdrive) connection, and a handler's
   own transactions nest inside it. The same transaction tells whoever watches a record of its
   key changes ([notifications.md](notifications.md#watching)). Reads run without a transaction:
   one would make their parallel queries wait on a single connection and add four statements to
   each. So do the lookups only those who may save can make, such as `previewOrderLine`. A save
   listed among them by mistake would show here as "System" and tell no watcher, so
   `apps/server/test/lookups-save-nothing.test.ts` calls every one and checks that it saves
   nothing.
   **Through an AI** ([mcp.md](mcp.md)), the same statement sets `rlone.via_ai`, kept in the
   `via_ai` column, and History reads "ZZ Name via AI MCP", whichever AI it is. The MCP endpoint
   says so in `x-rl-one-via`, which the `/rpc` proxy drops from browsers. Changes made before the
   column existed don't say.
   **An upload** comes over plain HTTP, outside that middleware, so `AttachmentStore.upload`
   names the user itself, around the new row only: the file is already in storage by then. Any
   other write outside RPC has to call `nameActor` (`apps/server/src/history/session.ts`) too, or
   it shows as "System".
3. **Scripts name themselves.** The old system importer connects as `orderline-import`, the
   RL ERP rates import as `rl-erp-import` and the seed as `dev-seed`, set as connection startup
   settings (`historySession` in `apps/server/src/history/session.ts`). Their new and removed
   rows are recorded **briefly**: that the row was made or removed, without its fields, so a bulk
   load does not write every row twice. Their updates keep before and after values.
4. **Reading it.** `listRecordHistory({ kind, key, before?, limit? })` returns a page of a
   record's history, newest first, keyed by the record as its page names it (customer code,
   spec item number, quote/order/job/PO/despatch/invoice/GRN/return/trip/complaint/quote request number, or the row id of
   a supplier invoice, CRM task, stock part, die or plate). `before` is the `nextBefore`
   of the previous page. The list is `RecordHistory` in
   `apps/web/src/components/history/history-sheet.tsx`. A part kept by id (`part_id`,
   `to_part_id`, `stock_board_part_id`…) is shown by its item number, and a line or job moved
   to another item reads "Switched line 1 from ZZ100 to ZZ100.1".

   `listAreaHistory({ area, before?, limit? })` is the same for a Setup screen or a shared board.

A write with nobody named (a customer's order-status link, SQL run by hand) shows as "System".

## What a row holds

| Column | |
| --- | --- |
| `at` | the transaction's time, so everything one save changed shares it |
| `actor` | an `auth_user` id, `orderline-import`, `rl-erp-import`, `dev-seed`, or null |
| `via_ai` | whether the person made it through an AI rather than on screen |
| `table_name`, `record_id` | the row; a key of several columns is joined with `/` |
| `action` | `insert`, `update` or `delete` |
| `root_table`, `root_id` | the record whose History shows it (a sales order for one of its lines) |
| `label` | what a child row is called: its line number, a contact's surname |
| `changes` | `{"column": [old, new]}` |

An update keeps only the columns that changed; one that changes nothing recorded writes no row.
An insert or delete keeps the row's filled-in columns (blank strings, empty lists and `false`
are left out). A row that a save deletes and inserts again, as many do with a list, is one update
with what differs, or no entry when nothing does. Timestamps (`created_at`, `updated_at`, `updated_by`), generated columns and
idempotency keys are never recorded. `bytea` columns and any value over 2 KB (a quote's
results, a proof-of-delivery image) are kept as `{"omitted": <md5>}`, so History shows the
change without the bytes. A JSON column in `whole_columns` (a price book, a daily tasks sheet) is
kept in full, but an update keeps only the parts of it that differ (`jsonb_changed`).

When a record's key changes (a customer renamed to a new code), its history follows it. A child
row deleted along with its record keeps the record it was filed under.

## Who sees what

Reading a kind's history needs the permission that opens the record
(`HISTORY_KIND_PERMISSIONS` in `packages/domain/src/ChangeHistory.ts`). Within it, a field's
values show to the staff its record's page shows them to. `HISTORY_FIELDS`
(`apps/server/src/history/fields.ts`) lists every column by table and says which:

| Group | Needs |
| --- | --- |
| `open` | nothing more |
| `price` | `prices.view`: selling prices and values |
| `cost` | `costs.view`: costs, and supplier and purchase order prices |
| `markup` | `costs.view` or `margins.view`: an item's markups |
| `margin` | `prices.view` and `margins.view`: a quote's margins |
| `costing` | `prices.view`, `costs.view` and `margins.view`: a quote's results |
| `workings` | seeing a quote's workings (`seesQuoteWorkings`): its inputs and buying exchange rate |
| `contact` | `contacts.view`: addresses, phone numbers, emails, contact people, credit standing |
| `never` | shown to nobody: storage keys and digests |

Everyone else sees that the field changed but not its values. So does everyone for a column that
isn't listed, and a test fails until it is. A child row's label follows its column too. Without
`contacts.view`, phone numbers and emails inside notes and other text read "[contact hidden]".

## Files and comments

A file or comment added, changed or deleted shows in the History of the record it is on. History
keeps a file's name, note, revision and approval, never its content: a deleted file can't be
opened from there. It keeps a comment's old words when it is edited, and all of them when it is
deleted, however long.

They are the two tables whose rows belong to any of several kinds of record. Their
`root_table` is `*`, and `attachment_history_root` or `comment_history_root` works out which.

- **Comments** need what the record needs, as `listComments` does. Without `contacts.view`, phone
  numbers and emails in them are hidden here, as in all text.
- **Files** show only to those who see them on the record's Files panel
  (`ATTACHMENT_KIND_ACCESS`), which can need more than opening the record. An
  [original quote file](attachments.md#original-quote-files) shows only with
  `ORIGINAL_QUOTE_VIEW`, deleted or not. For anyone else the entry is left out, not blanked: the
  Files panel doesn't say the file is there either.

Both began in `20270211050109_history_files_and_comments.sql`: what was deleted or reworded
before then is lost.

## Setup screens and shared boards

`HISTORY_AREA_TABLES` (`packages/domain/src/ChangeHistory.ts`) lists the areas, each with its
tables and the permission its screen needs: every Setup screen, board price books, staff
preferences, the week crew, the daily tasks sheet, the delivery board, price increases and the
accounting periods. An area lists the changes to its tables, whatever record they belong to, so a
row since removed is still there: a cancelled price book, a deleted note. A screen shows it with
`<Page history="…">` or `<AreaHistoryButton>`. Values follow `HISTORY_FIELDS` as on records, and a
code's attributes follow `hiddenAttributes` as on Setup › Codes.

Document numbers aren't recorded as they are taken, since every document takes one. Raising one
by hand on Setup is: the save writes that entry itself, with `note_change`.

## Trips

A trip's stops, planned order lines, collections and collection stops show in its History as they
are put on, changed and taken off. Their place (`seq`) isn't recorded: moving one stop numbers
them all again. Instead `notingTripOrder` (`apps/server/src/transport/tripOrder.ts`) compares the
order before and after a save, and when what stayed on the trip is in another order it writes one
entry on the trip, "Order of stops", with both. A collection stop moved to another trip shows on
both. Places on the delivery board (`sort_order`) and the order of tags and die types are left out
for the same reason.

## Which tables

`change_history_tables` lists every recorded table and the record its rows belong to, with any
columns of its own to leave out (`skipped_columns`), to keep in full past 2 KB
(`whole_columns`) or to be known by instead of its primary key (`identity_columns`: a trip's stop
by its BOL, not its place). It covers
customers (contacts, delivery addresses, customer prices and their bands, credit overrides),
suppliers (contacts, addresses, materials and price bands, part prices), specs (versions,
quantity breaks, route, components, charges, samples, documents), quotes and breaks, sales
orders (lines, charges, notes, call-offs), jobs (operations, bookings, receipts, material
issues, kit components), purchase orders and lines, despatches (lines, pallets, proofs),
invoices and lines, goods receipts and lines, supplier invoices and lines, customer returns and
lines, returns to suppliers, trips, CRM tasks, pallets, parts, tooling, and the setup and code
tables. `20270211060835_history_of_every_save.sql` added supplier quote requests, price increases,
item flags, run notes, a job's rolls, inks, tool repairs, roll and board supplier rules, sheet
limits, what is on a trip, the delivery board, crews, daily tasks, staff preferences and the rest
of the Setup lists: what was changed or deleted there before it is lost. Goods receipts, supplier invoices, returns, trips and CRM tasks were added later
(`20270210135808_files_comments_history_on_more_records.sql`): their history starts there.

Left out on purpose: the live change feed, who is editing which page (`page_editors`), search text, sign-in sessions, the
numbers documents take, the order of things on a trip or a list, and tables that are already a log of their own
(`stock_movements`, `spec_events`, `quote_events`, the price history tables,
`staff_access_audit`, stocktake counts, production timers).

### Tables with their own log

Those logs say "via AI MCP" too: each that shows who made a change (stock movements, stocktake and
ink counts, order line amendments and date moves, quote, item and board decision events, invoice
amendments and sends, expected delivery changes, supplier price history, recosts, item deletions, staff
access) has a `via_ai` column whose default reads the save's transaction, so no insert names it,
and its query shows the name through `said_by(name, via_ai)`
(`20270211072125_logs_say_via_ai.sql`). Give a new log both. Rows from before don't say. Customer
price history, price book versions and floor timers show no name, so there is nothing to mark.

## Adding a table

A migration that creates a business table people edit records it too:

```sql
SELECT record_history('my_things');                                   -- a record of its own
SELECT record_history('my_thing_lines', 'my_things', 'thing_id', 'line_no');  -- a child row
```

The arguments are the table, the record it belongs to, the column naming that record (or an
expression over `$1`, the row as `jsonb`, for a grandchild:
`'(SELECT spec_id FROM spec_versions WHERE id = ($1->>''spec_version_id'')::int)'`), and the
column that names a row in History (or an expression over `$1`, to name it by what it points at).
List its columns in `HISTORY_FIELDS`, as
for any column added to a recorded table. `record_history` adds the table to `change_history_tables`
and (re)creates its trigger; `SELECT track_change_history();` recreates every one, after a table
gains a column that should be left out or hashed. A test fails if a listed table has no trigger,
and `change-history-coverage.test.ts` fails for one no screen shows: a table that is no part of a
record goes in an area of `HISTORY_AREA_TABLES`.
A new kind of record page shows History by adding its kind to `HISTORY_KINDS`
(`HISTORY_ROOT_TABLES`, `HISTORY_KIND_PERMISSIONS`) and `<RecordTabs>` to the page ([ui.md](ui.md#record-pages)).
`apps/web/test/record-registry.test.ts` fails for a record page without them.

`change_history` is not in the live change feed (`live_changes_ignores`): each of its rows comes
from a change to a table that is, in the same transaction.

## Size and retention

Nothing is deleted. History is the point of the table, and its rows are small: an edit keeps
only the fields it changed, large values are hashed, and imports are recorded briefly. Three
B-tree indexes serve reading (`root_table, root_id, id DESC` for a record's page, `table_name, id
DESC` for a Setup screen's, `table_name, record_id, id DESC` for renames, rows put back and deleted
children) and a BRIN index on `at`
makes clearing old rows cheap should that ever be wanted (`DELETE FROM change_history WHERE at <
...`).
