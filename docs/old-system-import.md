# Moving the data out of the old system

How RL Packaging's records get out of the old system: first into an archive that keeps
everything, then into RL One. Three steps, each only reading what the one before wrote:

1. **Extract.** [`tools/orderline-export/extract.py`](../tools/orderline-export/extract.py)
   reads the old system through the old-system connector and writes a *snapshot*: a directory
   with `manifest.json` and one JSON file per record. It reads everything the connector can
   read, whether or not RL One has a place for it yet, and only reads.
2. **Archive.** [`tools/orderline-export/archive.py`](../tools/orderline-export/archive.py)
   loads the snapshot into one SQLite file. With it, the business keeps all of its
   old-system data even if the old system goes away tomorrow.
3. **Import.** `pnpm import:orderline` ([`apps/server/src/import-orderline.ts`](../apps/server/src/import-orderline.ts))
   loads what RL One has tables for into an RL One database and prints what it loaded,
   what it skipped and why, and totals to check against the old system.

The snapshot and the archive are live business data: customer names, prices, invoices.
Keep them outside any repository (both tools refuse a path inside a git checkout), on
machines only the people who need them can reach, and never commit or share them. Keep
them after the migration too: they are the only copy of what RL One does not import.

## What the extractor reads, and how gently

It calls only reads, each on an allowlist in the script, and checks every one against the
connector's own registry before its first request: it stops if any is a write, unknown, or
one of the reads that prints a document (`pallet_labels`, `job_sheet`, `despatch_note`,
`quote_document`), since the old system may record a print. It never prints, emails, saves or
books anything.

Coretime is one shared server, so the extractor uses one session, one request at a time,
`--delay` seconds between requests (0.4 by default), and backs off exponentially (2 s, 4 s,
8 s … up to 2 minutes) when the server or the network fails. A login failure stops it.

Stages run in order, the bulk reads first so that even a short night captures most of the
data:

| Stage | What it reads |
| --- | --- |
| `reference` | The 28 code tables |
| `lists` | Every list screen: accounts, specs, materials, styles, machines, formes, stereos, samples, stock, CRM tasks, invoices and credit notes, orders, PO book, despatch history, quality reports, job status, production and delivery plans, employee KPIs. Lists by date are read a year at a time from `--since` |
| `reports`, `other_reports` | Every stock, price, valuation, customer and purchasing report and export (CSV, or the PDF when the old system only prints it) |
| `history_reports` | Every report over a period (invoices, order intake, gross profit, markup, sales valuations, production, downtime, efficiency, receipts, returns, weights …), once per year from `--since` |
| `customers`, `prospects`, `suppliers` | Each account in full, with contacts and addresses |
| `account_history` | Each customer's order lines and order history by spec, each supplier's PO lines, each machine's job lists, whatever their date |
| `sales_orders` | Each order with its lines and charges, from the order lists and every account's history |
| `specs` | Each spec on the spec and sample lists, on an order line or holding board stock: latest version, quantity breaks and prices, notes, version history, price audit, samples, origination, documents, and every earlier version's prices and notes |
| `jobs`, `despatches`, `purchase_orders` | Each line's job with every operation's booking history; each despatch; each PO with goods-in |
| `stock`, `stock_history` | Each part's pallets and its last 100 stock movements (parts with no stock now in `stock_history`) |
| `invoices` | Each invoice and credit note, with its print/Sage status |
| `calendars` | Each machine's production calendar, every year from `--since` to next year |
| `trips` | Every delivery and collection trip with its drops |
| `quality` | Each quality report in full |
| `live` | Customer portal quote and order requests, open machine runs |

Each record is written to its own file as soon as it is read, so a run that stops for any
reason continues where it stopped when you run the same command again. `manifest.json`
records when each stage ran, how many records it read, and every error; `errors.jsonl` has
the details. A record that only partly read (say a spec whose prices failed) is saved as
incomplete and read again on the next run. A list or report that hit the connector's row
cap is recorded as an error (`truncated`); none should, since long ones are read a year at a
time.

What no read reaches: printed documents (job sheets, despatch notes, invoice and
acknowledgement PDFs, which the old system makes from the data above), archived
specifications (a separate file; none existed when the connector was built), and the two
reports that need one customer each (Specification List, Customer Pick List), whose data
the spec and order reads already hold.

## 1. Run the extractor after hours

### Where to run it

Any Linux machine that can reach the old system and stay on overnight; a server is better
than a laptop. It needs:

- Python and [uv](https://docs.astral.sh/uv/).
- The old-system connector checked out **on `main`**, with its `.env` holding the old system
  login (the script never sees or stores the password). An older checkout lacks reads this
  script uses, and the script refuses to start on it.
- This repository (only `tools/orderline-export` is used).
- A few GB of disk for the snapshot and the archive, on a disk only you can read
  (ideally encrypted).

Run it as a systemd user service (below): it keeps going when you log out, restarts after a
crash or a network failure, and resumes after a reboot. A full run makes one request per
record (tens of thousands) and can take more than one night.

### Run it

Try it first on a handful of records (a few minutes, still read-only):

```sh
cd ~/rl-one
uv run --project ~/orderlineconnector python tools/orderline-export/extract.py \
  --out ~/orderline-export/smoke --limit 5 -v
```

`--limit` caps every detail stage, so that snapshot's manifest says `complete: false`. Look
at a few record files, then delete the directory.

The real run, as the service `orderline-export`:

```sh
tools/orderline-export/install-service.sh
```

It checks the connector first, writes `~/.config/systemd/user/orderline-export.service`, and
starts it. The defaults are `~/orderlineconnector`, `~/orderline-export/snapshot` and
`~/orderline-export/orderline-archive.sqlite`; `--connector`, `--out`, `--archive` and
`--delay` change them. The archive is loaded again after every stage, so it is never more
than one stage behind. Then:

| What | Command |
| --- | --- |
| Progress | `python3 tools/orderline-export/progress.py ~/orderline-export/snapshot` (`watch -n 60 …` to keep it on screen) |
| Log | `journalctl --user -u orderline-export -f` |
| Pause, resume | `systemctl --user stop orderline-export`, `… start orderline-export` |
| When it has finished | `systemctl --user disable orderline-export`, or it reads again after each reboot |

`progress.py` shows each stage's records against the number it will hold (`?` until the lists
it is worked out from are read, and later stages' totals grow as orders are read), errors,
and for the stage running now the rate and time left. The service restarts two minutes after
a failure, but not when the old system refuses the login (a retry could lock the account) or a
check refuses the run; the log says which.

Without systemd, the same run in a terminal (`tmux` keeps it alive when SSH drops):

```sh
uv run --project ~/orderlineconnector python tools/orderline-export/extract.py \
  --out ~/orderline-export/snapshot --archive ~/orderline-export/orderline-archive.sqlite
```

If it stops (network, Coretime restart, the night ends), run the same command again. It
skips what it already has and retries what failed. Useful flags:

| Flag | Use |
| --- | --- |
| `--only <stage>` (repeatable) | Run some stages only, e.g. `--only invoices` |
| `--refresh` | Read records again even if saved (with `--only`, to bring a stage up to date) |
| `--since 2010-01-01` | First year of the lists and reports read year by year (default 2010). Older orders and POs are still found through each account's history |
| `--calendar-year 2027` (repeatable) | Production calendar years (default: `--since`'s year to next year) |
| `--delay 1` | Slow it down if Coretime is busy |
| `--archive FILE` | Load the snapshot into this SQLite file after every stage |

When it finishes, `manifest.json` says `complete: true` and lists any records that failed
for good (for example a works order the old system no longer has).

## The archive

`archive.py` turns the snapshot into one SQLite file (`--archive` runs it after every stage;
run it by hand with `python3 tools/orderline-export/archive.py <snapshot> --db <file>`). Loading again
replaces records with their latest copy, so it is safe after every run. It holds:

| Table | What |
| --- | --- |
| `records` | Every record (`stage`, `key`, `fetched_at`, `complete`, `data` as JSON) |
| `rows` | Each row of every list and report, and of each account's history |
| `files` | The PDFs of reports the old system only prints |
| `errors` | What could not be read |
| `meta` | The manifest, the snapshot's path, when it was loaded |

plus a view per list and report with a column per field, e.g. `list_customers`,
`list_orders_by_date`, `report_gross_profit` (all years). Open it with `sqlite3`, DB Browser
for SQLite or DuckDB:

```sql
SELECT * FROM list_customers;
SELECT key, json_extract(data, '$.spec.customer') FROM records WHERE stage = 'specs';
SELECT stage, count(*) FROM records GROUP BY stage;
```

Copy the file to a second machine (and an off-site copy) after each run: it is the
business's copy of the old system. If the data should live in Postgres instead, `pgloader`
or DuckDB moves the file across in one command.

## 2. Load it into a local database and check it

```sh
pnpm db:up && pnpm db:migrate
pnpm import:orderline --input ~/orderline-export/snapshot --dry-run
```

A dry run does the whole load in one transaction, prints the report, and rolls it back, so
it also shows what the database would refuse. Read the report:

- **Snapshot**: stages missing from it, records only partly read, and record files that
  could not be decoded (skipped; the report names each one).
- **Records the old system would not give the extractor**, per stage, from the manifest: orders
  and POs deleted in the old system but still named elsewhere, specs no longer live, calendars
  and reports for years before RL went live on the old system, and so on.
- **Stages read but not imported**: those RL One has no table for (see below), with how many
  records each holds.
- **Table** counts: new, updated and skipped rows per table.
- **Number series**: each series moves past the highest number it now holds, so the next
  order, PO, despatch or invoice RL One raises never repeats an old-system number. Items are
  numbered per customer instead ("Item numbers" below). A series
  that is full is reported (its range ceiling is in [the departures](departures.md#number-ranges)).
- **Totals** to compare with the old system's own screens: open order lines and value, open jobs
  and POs, pallets and stock value, invoice counts and total. They count the whole database,
  so compare them on a database that held nothing else.
- **Checked against the old system's own reports**: the load compared, record by record, with
  what the old system itself reported when the snapshot was taken, counting only the
  snapshot's own documents on the RL One side. Each line gives the old system's figure, RL
  One's, and every difference by name:
  - records read against records held (accounts, suppliers, specs, orders and lines, jobs,
    POs, despatch notes and lines, invoices);
  - orders and POs named in the account histories, and POs named on order lines, that the
    snapshot could not read (deleted in the old system);
  - open order lines and their value (`outstanding-orders-by-customer`), open POs and their
    value (`outstanding-purchase-orders`, whose prices are cut to the cent, so a cent a unit
    is allowed), stock per part (the `stock` list) and invoices awaiting print.

  A difference here is either an import bug or something the old system itself disagrees
  about; say which in the cut-over notes.
- **Warnings**, grouped, with examples (specs whose scores do not add up to their blank are listed
  in full, to be put right in the old system or RL One before they run): codes created because records use them, placeholder
  accounts for records naming a customer or supplier the snapshot lacks, addresses whose
  province was not recognised, records the database refused (with Postgres's reason), and
  so on.

Then load it for real and look around the staff screens with `pnpm dev`:

```sh
pnpm import:orderline --input ~/orderline-export/snapshot
```

Loading again is safe. The import remembers what it wrote (`orderline_import_keys`), so a
second run with the same snapshot changes nothing, and a later snapshot updates what an
earlier one loaded. It never overwrites a record created in RL One: a customer, spec, order
or document with the same code or number that the import did not create is left alone and
reported.

## 3. Load production

1. Freeze the old system for the cut-over (or accept that what staff enter after the extract
   is re-keyed), and run the extractor one last time with `--refresh` for the stages that
   change daily (`--only lists --only account_history --only sales_orders --only jobs
   --only despatches --only purchase_orders --only stock --only invoices`).
2. Take a Neon snapshot of the production branch (or create a branch from it) so the load
   can be undone by restoring it.
3. Point `DATABASE_URL` at production. The importer refuses any database not on this
   machine unless `--confirm-remote` names its host:

   ```sh
   DATABASE_URL='postgres://…@ep-example.neon.tech/rlone' \
     pnpm import:orderline --input ~/orderline-export/snapshot --dry-run \
       --confirm-remote ep-example.neon.tech
   ```

4. If the dry run's report matches what you saw locally, run it again without `--dry-run`.
5. Check the totals against the old system, spot-check a few customers, open orders and
   invoices in the staff app, and keep the report with the cut-over notes.

To undo, restore the Neon snapshot.

## What the import does

Everything runs in one transaction, in foreign-key order: code tables, flutes, machines and
calendars, styles, suppliers, materials and price bands, customers and prospects (with
contacts and delivery addresses), board sheets, specs (current version, quantity breaks,
route), sales orders, jobs, purchase orders and goods-in, stock pallets, despatches,
invoices, CRM tasks, then the number series. Each record has its own savepoint: one the
database refuses is rolled back, reported, and skipped.

It keeps the old system's numbers (orders, jobs, POs, GRNs, despatches, invoices), dates,
statuses and prices. Rows it creates are `created_by` a user with no sign-in,
`orderline-import`.
An order line's job keeps its old-system number, even where RL One would number it
differently ([job numbers](departures.md#job-numbers)).

**Item numbers.** the old system has no field for RL Packaging's own item number, so the import
reads it from each spec's customer reference, then its alternative reference: two to five
letters, digits, and any decimal, letters or suffix ("12-3456 - ZZP238", "ZZL5.3A Wrap"). The
letters must be the customer's: those its account code starts with, or ones on two or more of its
specs (`oldItemNumbers` in `mapping.ts`). They become the customer's letters for new items. The
report's warnings list, with their old-system numbers:

- specs with no clear old number, each given the customer's next new one (from 1000). A number at
  the very end of a 25-character reference counts as unclear, because the old system cuts references
  there and the end may be missing;
- specs that shared one number, usually the parts of a set, told apart as `-001`, `-002`;
- specs whose old number RL One had already used.

Loading again changes no item's number, except one that is still the bare old-system number from
an import before items had their own. `specs.spec_no` keeps the old-system number, which the
screens search by.

Stock arrives as each pallet's current quantity, with one opening-balance movement per
pallet; on a later load a changed pallet gets an adjustment and a pallet the old system no
longer has is emptied. Parts in `stock_history` (no stock when the list was read) are
created as parts with no pallets.

A few old-system values mean something else in RL One:

- An order line whose order screen shows no due date while the order list (`orders-by-date`)
  does is one the old system has closed, including one closed short: it is imported complete,
  due when the list says.
- A unit's "per" value: the old system marks a lot price with 99999, RL One with 0
  ([lot prices](departures.md#lot-prices)), and the old system's 0 (pallet, case)
  is per one unit in RL One.
- An account code with a leading mark RL One's codes can't hold loses it (`#ZZ100` becomes
  `ZZ100`) and is reported; if that code is taken by another account, it is not imported.
- A spec's blank. The old system's is the whole piece of board bought for the spec, with every box
  cut from it and the trim; RL One's is one box, multiplied by the number out. So for a spec
  several out (or with trim) the old system's blank becomes the ordered sheet, and one box's blank is
  its scores' total, or the blank less trim shared between the boxes when it has none. On stock
  board the number out counts every box from a stock sheet (the old system's blanks per sheet times
  its number out). `blankLayout` in `mapping.ts` does this. Checked on the December 2026 snapshot:
  of 64 board POs for a single order line, the 46 that bought the old system's blank get the same
  sheet from RL One; the other 18 bought a size that is not on the spec in the old system either.
- A one-off order charge at 0 has been invoiced (the old system clears its value then); one with a
  value is still to bill, and RL One bills it with the order's next despatch.
- A minimum stock set in the old system (customer stock status report) becomes the part's
  minimum stock.
- The `STOCK` account, which owns the old system's "stocked specs" (RL's own generic boxes),
  becomes RL One's house account (`customers.house_account`), so its items are stock items any
  customer can order and their stock shows as Finish stock. The code is
  `ORDERLINE_HOUSE_ACCOUNT` in `accounts.ts`. If another account is already the house account,
  it stays so and the report says so.

The stages the extractor reads only for the archive feed the report, not tables:
`account_history` (cross-checks: every order and PO line it names is also in the detail
stages) and `other_reports` (the reconciliation, and minimum stock).

## What it does not import

All of the following is in the snapshot and the archive. RL One has tables for most of it now
(they came after the importer), so these are still to be mapped before go-live, or left behind on
purpose:

- Customer-specific prices (`prices.customer_prices` of each spec, to `customer_prices`). Most are
  marked GBP in the old system, which RL does not sell in, so their currency has to be settled first.
- Customers' currency: the snapshot has none, so every customer arrives as CAD.
- Formes and stereos (to `tooling`). Many have no real number ("On File"), and RL One wants one
  number per die or plate.
- Samples (to `spec_samples`).
- Production bookings and material issues (`jobs` records hold both): job operations keep their
  booked totals.
- Drivers and vehicles (to `drivers` and `trucks`), and `trips` (delivery and collection trips,
  with their drops).
- A partition's slots and a two-piece box's second blank.
- Code tables: delivery post codes, default delivery costs (both on Setup > Freight) and lead times
  (Setup > Document numbers) are entered by hand; RL One has no table for pallet transport costs.
- Stages read for the archive only: `quality` (quality reports, which RL One has no table for),
  `live` (production runs, and portal order and quote requests, open when it was read)
  and `history_reports` (reports over past years: RL One works its reports out from its own
  records). The report counts their records.
- Credit notes: the old system's reads do not say which invoice a credit note credits, and RL
  One requires that link.
- Stock movement history (each part's last 100 movements, in `stock` and `stock_history`):
  the old system's movements name no pallet, so each pallet starts with an opening balance.
- The other archive reports in `other_reports` (valuations, price lists, the contacts
  export), beyond what the reconciliation and minimum stock use.
- CRM task assignees: the old system's users are not RL One users, so the name is kept in the
  task's notes.
- Spec version history and the plans.

Earlier spec versions that an old order or pallet still names are made from the current
version (the archive has their prices and notes, not their full design) and reported.

## Tests

- Importer: `apps/server/test/orderline-import.test.ts` loads a made-up snapshot (all codes
  `ZZ…`), reads it back through the RPC handlers, loads it again unchanged, checks the number
  series, item numbers, a dry run, that RL One's own records are left alone, unit values, closed-short
  lines, account codes, the archive stages and the reconciliation. `pnpm test` runs it.
- Extractor and archive: `tools/orderline-export/test_extract.py`, against a fake
  connector, checks the allowlist against the real registry (and that nothing prints),
  every stage, year-by-year reads, resuming, retries and backoff, the manifest, and the
  SQLite archive:

  ```sh
  cd tools/orderline-export
  uv run --project ~/orderlineconnector python -m unittest test_extract
  ```
