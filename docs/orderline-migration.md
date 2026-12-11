# Moving the data out of OrderlineBOX

How RL Packaging's records get from OrderlineBOX into RL One. It happens in two steps that
never touch each other:

1. **Extract.** [`tools/orderline-export/extract.py`](../tools/orderline-export/extract.py)
   reads OrderlineBOX through the OrderlineConnector and writes a *snapshot*: a directory
   with `manifest.json` and one JSON file per record. It only reads.
2. **Import.** `pnpm import:orderline` ([`apps/server/src/import-orderline.ts`](../apps/server/src/import-orderline.ts))
   loads a snapshot into an RL One database and prints what it loaded, what it skipped and
   why, and totals to check against OrderlineBOX.

A snapshot is live business data: customer names, prices, invoices. Keep it outside the
repository (the extractor refuses a directory inside a git checkout), never commit or share
it, and delete it when the migration is done.

## What the extractor reads, and how gently

It calls only reads, each on an allowlist in the script: enquiry screens (customer,
supplier, spec, order, PO, stock and invoice lists), the 28 code tables, vetted report and
export screens (CSV), and the connector's detail getters registered with `writes=False`
(`get_customer`, `get_spec`, `get_sales_order`, `get_job` and so on). Before its first
request it checks every allowlisted name against the connector's own registry and stops if
any is a write or unknown. It never prints, emails, saves, or books anything.

Coretime is one shared server, so the extractor uses one session, one request at a time,
`--delay` seconds between requests (0.4 by default), and backs off exponentially (2 s, 4 s,
8 s … up to 2 minutes) when the server or the network fails. A login failure stops it.

Stages run in order: `reference`, `lists`, `reports` (bulk lists first), then the detail
records `customers`, `prospects`, `suppliers`, `specs`, `sales_orders`, `jobs`, `despatches`,
`purchase_orders`, `stock`, `invoices`, `calendars`. Each record is written to its own file as
soon as it is read, so a run that stops for any reason continues where it stopped when you
run the same command again. `manifest.json` records when each stage ran, how many records it
read, and every error; `errors.jsonl` has the details. A record that only partly read (say a
spec whose prices failed) is saved as incomplete and read again on the next run.

## 1. Run the extractor after hours

Run it on a machine with the OrderlineConnector checked out and its `.env` holding the
OrderlineBOX login (the script never sees or stores the password). Schedule it outside
working hours: a full run can make tens of thousands of requests and take several hours.

Try it first on a handful of records (a few minutes, still read-only):

```sh
uv run --project ~/orderlineconnector python tools/orderline-export/extract.py \
  --out ~/orderline-export/smoke --limit 5 -v
```

`--limit` caps every detail stage, so that snapshot's manifest says `complete: false`. Look
at a few record files, then delete the directory.

The real run:

```sh
uv run --project ~/orderlineconnector python tools/orderline-export/extract.py \
  --out ~/orderline-export/2026-12-20
```

If it stops (network, Coretime restart, the night ends), run the same command again. It
skips what it already has and retries what failed. Useful flags:

| Flag | Use |
| --- | --- |
| `--only <stage>` (repeatable) | Run some stages only, e.g. `--only invoices` |
| `--refresh` | Read records again even if saved (with `--only`, to bring a stage up to date) |
| `--since 2020-01-01` | Earliest order, PO and despatch date to list |
| `--calendar-year 2027` (repeatable) | Production calendar years (default: this year and next) |
| `--delay 1` | Slow it down if Coretime is busy |

When it finishes, `manifest.json` says `complete: true` and lists any records that failed
for good (for example a works order OrderlineBOX no longer has).

## 2. Load it into a local database and check it

```sh
pnpm db:up && pnpm db:migrate
pnpm import:orderline --input ~/orderline-export/2026-12-20 --dry-run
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
pnpm import:orderline --input ~/orderline-export/2026-12-20
```

Loading again is safe. The import remembers what it wrote (`orderline_import_keys`), so a
second run with the same snapshot changes nothing, and a later snapshot updates what an
earlier one loaded. It never overwrites a record created in RL One: a customer, spec, order
or document with the same code or number that the import did not create is left alone and
reported.

## 3. Load production

1. Freeze OrderlineBOX for the cut-over (or accept that what staff enter after the extract
   is re-keyed), and run the extractor one last time with `--refresh` for the stages that
   change daily (`--only lists --only sales_orders --only jobs --only despatches --only
   purchase_orders --only stock --only invoices`).
2. Take a Neon snapshot of the production branch (or create a branch from it) so the load
   can be undone by restoring it.
3. Point `DATABASE_URL` at production. The importer refuses any database not on this
   machine unless `--confirm-remote` names its host:

   ```sh
   DATABASE_URL='postgres://…@ep-example.neon.tech/rlone' \
     pnpm import:orderline --input ~/orderline-export/2026-12-20 --dry-run \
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

- Code tables RL One has no table for yet: delivery post codes, default delivery costs,
  drivers, vehicles, lead times, pallet transport costs.
- Formes, stereos and samples (the snapshot lists them, for reference).
- Customer-specific prices and sales order charges.
- Production bookings: job operations keep their booked totals.
- Despatch pallets and trips.
- Credit notes: OrderlineBOX's reads do not say which invoice a credit note credits, and RL
  One requires that link.
- Stock movement history: each pallet starts with an opening balance.
- CRM task assignees: OrderlineBOX users are not RL One users, so the name is kept in the
  task's notes.

Earlier spec versions that an old order or pallet still names are made from the current
version (OrderlineBOX's reads give only the current one) and reported.

## Tests

- Importer: `apps/server/test/orderline-import.test.ts` loads a made-up snapshot (all codes
  `ZZ…`), reads it back through the RPC handlers, loads it again unchanged, checks the number
  series, a dry run, and that RL One's own records are left alone. `pnpm test` runs it.
- Extractor: `tools/orderline-export/test_extract.py`, against a fake connector, checks the
  allowlist against the real registry, resuming, retries and backoff, and the manifest:

  ```sh
  cd tools/orderline-export
  uv run --project ~/orderlineconnector python -m unittest test_extract
  ```
