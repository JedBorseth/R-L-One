# Moving the data out of OrderlineBOX

How RL Packaging's records get out of OrderlineBOX: first into an archive that keeps
everything, then into RL One. Three steps, each only reading what the one before wrote:

1. **Extract.** [`tools/orderline-export/extract.py`](../tools/orderline-export/extract.py)
   reads OrderlineBOX through the OrderlineConnector and writes a *snapshot*: a directory
   with `manifest.json` and one JSON file per record. It reads everything the connector can
   read, whether or not RL One has a place for it yet, and only reads.
2. **Archive.** [`tools/orderline-export/archive.py`](../tools/orderline-export/archive.py)
   loads the snapshot into one SQLite file. With it, the business keeps all of its
   OrderlineBOX data even if OrderlineBOX goes away tomorrow.
3. **Import.** `pnpm import:orderline` ([`apps/server/src/import-orderline.ts`](../apps/server/src/import-orderline.ts))
   loads what RL One has tables for into an RL One database and prints what it loaded,
   what it skipped and why, and totals to check against OrderlineBOX.

The snapshot and the archive are live business data: customer names, prices, invoices.
Keep them outside any repository (both tools refuse a path inside a git checkout), on
machines only the people who need them can reach, and never commit or share them. Keep
them after the migration too: they are the only copy of what RL One does not import.

## What the extractor reads, and how gently

It calls only reads, each on an allowlist in the script, and checks every one against the
connector's own registry before its first request: it stops if any is a write, unknown, or
one of the reads that prints a document (`pallet_labels`, `job_sheet`, `despatch_note`,
`quote_document`), since OrderlineBOX may record a print. It never prints, emails, saves or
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
| `reports`, `other_reports` | Every stock, price, valuation, customer and purchasing report and export (CSV, or the PDF when OrderlineBOX only prints it) |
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
acknowledgement PDFs, which OrderlineBOX makes from the data above), archived
specifications (a separate file; none existed when the connector was built), and the two
reports that need one customer each (Specification List, Customer Pick List), whose data
the spec and order reads already hold.

## 1. Run the extractor after hours

### Where to run it

Any Linux machine that can reach OrderlineBOX and stay on overnight; a server is better
than a laptop. It needs:

- Python and [uv](https://docs.astral.sh/uv/).
- The OrderlineConnector checked out **on `main`**, with its `.env` holding the OrderlineBOX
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
a failure, but not when OrderlineBOX refuses the login (a retry could lock the account) or a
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
for good (for example a works order OrderlineBOX no longer has).

## The archive

`archive.py` turns the snapshot into one SQLite file (`--archive` runs it after every stage;
run it by hand with `python3 tools/orderline-export/archive.py <snapshot> --db <file>`). Loading again
replaces records with their latest copy, so it is safe after every run. It holds:

| Table | What |
| --- | --- |
| `records` | Every record (`stage`, `key`, `fetched_at`, `complete`, `data` as JSON) |
| `rows` | Each row of every list and report, and of each account's history |
| `files` | The PDFs of reports OrderlineBOX only prints |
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
business's copy of OrderlineBOX. If the data should live in Postgres instead, `pgloader`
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
- **Table** counts: new, updated and skipped rows per table.
- **Number series**: each series moves past the highest number it now holds, so the next
  order, PO, despatch or invoice RL One raises never repeats an OrderlineBOX number. A series
  that is full is reported (its range ceiling is in [the departures](orderline-departures.md#number-ranges)).
- **Totals** to compare with OrderlineBOX's own screens: open order lines and value, open jobs
  and POs, pallets and stock value, invoice counts and total. They count the whole database,
  so compare them on a database that held nothing else.
- **Warnings**, grouped, with examples: codes created because records use them, placeholder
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

1. Freeze OrderlineBOX for the cut-over (or accept that what staff enter after the extract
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
5. Check the totals against OrderlineBOX, spot-check a few customers, open orders and
   invoices in the staff app, and keep the report with the cut-over notes.

To undo, restore the Neon snapshot.

## What the import does

Everything runs in one transaction, in foreign-key order: code tables, flutes, machines and
calendars, styles, suppliers, materials and price bands, customers and prospects (with
contacts and delivery addresses), board sheets, specs (current version, quantity breaks,
route), sales orders, jobs, purchase orders and goods-in, stock pallets, despatches,
invoices, CRM tasks, then the number series. Each record has its own savepoint: one the
database refuses is rolled back, reported, and skipped.

It keeps OrderlineBOX's numbers (specs, orders, jobs, POs, GRNs, despatches, invoices),
dates, statuses and prices. Rows it creates are `created_by` a user with no sign-in,
`orderline-import`. Part numbers are already RL One's (`200247.001`, `ZZ 32 B W-0768x1280`).
An order line's job keeps its OrderlineBOX number, even where RL One would number it
differently ([job numbers](orderline-departures.md#job-numbers)).

Stock arrives as each pallet's current quantity, with one opening-balance movement per
pallet; on a later load a changed pallet gets an adjustment and a pallet OrderlineBOX no
longer has is emptied.

## What it does not import

All of the following is in the snapshot and the archive; RL One has no table for it yet, or
the import does not map it yet.

- Code tables RL One has no table for yet: delivery post codes, default delivery costs,
  drivers, vehicles, lead times, pallet transport costs.
- Formes, stereos and samples.
- Customer-specific prices (the Spec Price List's special prices) and sales order charges.
- Production bookings (`jobs` records hold each operation's bookings): job operations keep
  their booked totals.
- Delivery and collection trips, with their drops.
- Credit notes: OrderlineBOX's reads do not say which invoice a credit note credits, and RL
  One requires that link.
- Stock movement history (each part's last 100 movements): each pallet starts with an
  opening balance.
- CRM task assignees: OrderlineBOX users are not RL One users, so the name is kept in the
  task's notes.
- Spec version history, quality reports, the reports and the plans.

Earlier spec versions that an old order or pallet still names are made from the current
version (the archive has their prices and notes, not their full design) and reported.

## Tests

- Importer: `apps/server/test/orderline-import.test.ts` loads a made-up snapshot (all codes
  `ZZ…`), reads it back through the RPC handlers, loads it again unchanged, checks the number
  series, a dry run, and that RL One's own records are left alone. `pnpm test` runs it.
- Extractor and archive: `tools/orderline-export/test_extract.py`, against a fake
  connector, checks the allowlist against the real registry (and that nothing prints),
  every stage, year-by-year reads, resuming, retries and backoff, the manifest, and the
  SQLite archive:

  ```sh
  cd tools/orderline-export
  uv run --project ~/orderlineconnector python -m unittest test_extract
  ```
