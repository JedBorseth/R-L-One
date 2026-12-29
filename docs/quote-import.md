# Importing old quotes

RL Packaging's won quotes live on the shared drive as Excel quote letters and production
dockets, one folder per item: `04 Quotes/<A-Z>/<Customer>[ - CODE] - <year>/Actualized[ - note]/<item folder>/`.
The quote import reads them and loads each item into RL One as an **AI-converted item**
(docs/departures.md, "AI-converted items and quotes"): it waits for a person to
compare it with its files and mark it checked before it can be approved or ordered.

Only `Actualized` folders count: they are the quotes the customer accepted. Old documents and
obsolete folders inside them are skipped.

## The steps

Nothing but the code is in git: the files, what is read from them and every report stay on
the machine that runs the import (`~/rl-quote-import/` below), because they hold customer
names and prices.

1. **Copy** the folders off OneDrive into a snapshot, with rclone straight from the remote
   (not the mount, which can hand back Office files cut short):

   ```sh
   rclone copy "companydata:General/04 Quotes" ~/rl-quote-import/snapshot \
     --filter-from tools/quote-import/filters.txt --ignore-size --ignore-checksum \
     --timeout 2m --retries 5
   ```

   `--ignore-size` is needed because OneDrive reports Office files at the wrong size. If the
   copy stalls near the end, stop it and run it again: it carries on where it stopped.

2. **Read** the snapshot, offline: one JSON file per item folder and `index.csv`, a row each.

   ```sh
   uv run tools/quote-import/extract.py --snapshot ~/rl-quote-import/snapshot \
     --out ~/rl-quote-import/extracted
   ```

   The letters and dockets are templates that changed over the years, so fields are found by
   their labels ("QUOTE #", "Item #", "Product", "CAD #"), not by fixed cells. A file is a
   docket when it has a `Form` sheet with a product, and a letter when its first sheet has a
   `QUOTE #`, whatever its name says. Each folder gets a confidence: **high** when a letter and a
   docket agree and nothing is missing, **medium** when one of them is missing or something
   disagrees, **low** when the prices or both files could not be read (PDF only, old `.xls`).

3. **Prepare** the items to load, one record per item number:

   ```sh
   uv run tools/quote-import/prepare.py --extracted ~/rl-quote-import/extracted \
     --out ~/rl-quote-import/prepared --year 2026
   ```

   Scope: every high-confidence folder, and medium or low ones only when the folder's name
   ends in `--year` (decided 2026-12-17). A folder can hold several items (a top and a tray,
   ZZW138A and ZZW138B): each docket is its own item, so is each item a letter prices on
   its own line, and the letter's prices go to the item its line names. A docket whose item is
   "For ZZW6C" is the box that item is packed in, and is left out. When two folders have
   the same item number, the newer quote wins. `review.csv` has a row per item for a person
   to look through.

   **The docket and the letter are compared.** An item with both takes its size, board and
   description from the docket and its prices from the letter. When both state a size, a board or
   a medium upgrade and nothing on the letter matches the docket, the item gets a problem naming
   both values, and is at most medium confidence. (The load of 2026-12-17 ran before this check:
   its "high" does not mean the two agree. It also misread sizes a letter writes with fractions
   or inch marks, `14+1/4 x 11+1/8` or `15" x 12 x 10`, fixed since.)

   **Claude fills the gaps.** Items still missing prices, a size, board, style or description
   go to Claude, a few dozen at a time, with their folder's files (PDF letters included) and
   the spreadsheets' cells. For each, Claude writes `fills/<item_no>.json`: `description`,
   `size` (inches), `ect`, `flute`, `colour`, `style` (FEFCO number), `price_unit`, `breaks`,
   `quote_date`, `filled_from` and `notes`, with null for anything the files don't state.
   Claude never estimates a value, and corrects one the script misread only when the files
   are clear. Prepare again with `--fills ~/rl-quote-import/fills`: a fill's values replace
   the script's, new prices replace the price history read with the old ones, prices per
   pound or foot are left out, the notes become a problem for the person checking the item,
   and the item is at most medium confidence.

4. **Load**, dry run first:

   ```sh
   pnpm import:quotes --input ~/rl-quote-import/prepared --dry-run
   pnpm import:quotes --input ~/rl-quote-import/prepared
   ```

   The database is DATABASE_URL, or this checkout's on the shared dev server; any other host
   needs `--confirm-remote <host>`. It writes `load-report.csv` (every item and what happened)
   and `unmatched-customers.csv` beside the input.

5. **Attach the original files** to the items the load made, dry run first, then one customer:

   ```sh
   pnpm import:quote-files --snapshot ~/rl-quote-import/snapshot --dry-run
   pnpm import:quote-files --snapshot ~/rl-quote-import/snapshot --customer <code>
   pnpm import:quote-files --snapshot ~/rl-quote-import/snapshot
   ```

   On staging or production, also give `--confirm-remote <host>` and `--bucket` (see below).
   It writes `quote-files-report.csv` (every item) and `quote-files-to-do.csv` (the items a
   person has to finish) beside the snapshot.

## Attaching the original files

Each imported item gets copies of the files it was read from, as **original quote files** on
its Documents tab ([attachments.md](attachments.md#original-quote-files)), so whoever checks it
has the old quote beside it, and it still opens if the folder on the shared drive is moved
(Trello card 115). `pnpm import:quote-files` (`apps/server/src/import-quote-files.ts`, rules in
`apps/server/src/quote-import/QuoteFiles.ts`):

- Reads the **snapshot** the import read, not OneDrive, so every item's source path
  (`aiConversion.sourceFile`) matches a file. Four of the item folders were moved or renamed on
  OneDrive in the 11 days after the import; the snapshot still has them.
- Attaches the **source file** and the **rest of its folder**, subfolders included, except
  files RL One doesn't keep (shortcuts, Photoshop, video) and files over 90 MB.
- **A folder holding several items** (a top and a tray): a file whose name gives item numbers
  goes on those items; one that names none, such as the letter quoting them all, goes on every
  item of the folder. A file loose in a customer's `Actualized` folder goes on an item only
  when its name gives the item's number, and the item is listed for a person to finish.
- **Twice is safe:** a file already attached from the same path is skipped
  (`attachments.source_path`, unique per item).
- **Lists what didn't match:** `quote-files-to-do.csv` has every item whose source file could not
  be attached, or that was only partly attached. On the Items list, **No original quote** shows
  every imported item with no original quote file, to attach by hand.
- **Storage:** on this machine's database without `--bucket`, files go in their rows, as the
  demo seed keeps them. Staging and production keep files in R2, so they need `--bucket`
  (`rl-one-files-staging`, `rl-one-files`), written through Cloudflare's API with
  `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, or the Alchemy profile's token. The run
  refuses a bucket that doesn't hold a file the database names, so files can't go to the wrong
  stage's bucket.

Against the 12/17 snapshot, the 1,202 items the production load made all have their source
file: 1,201 get their whole folder (3,927 files, 800 MB) and one, loose in its customer's
`Actualized` folder, is listed for a person.

## What the loader does

- **Customer.** In order: a hand match in `customer-matches.csv` (`folder,code`, one row per
  customer folder); the customer whose item letters the item number starts with
  (`customers.item_prefix`); the one account whose code starts with those letters (ZZW001 for
  ZZW); the folder's code; the folder's name. Folders still unmatched are listed in
  `unmatched-customers.csv`, to fill in and run again.
- **Items already in RL One** (an item or quote with that number) are left as they are.
- **Letters that are another customer's** (an item filed in the wrong folder): skipped and
  reported.
- **A new item** keeps its old number (ZZW157), through `SpecRepo.create`, as a quote's number
  is kept when it is won. It gets the description and size from the docket's product line
  (length × width × depth), the style from the docket's style number or its words (RSC 201,
  HSC 200, FOL 203, 5PW 409, sleeve 503, pad 901, partition 933, die cut 101), the board
  grade (`ECT 32 C Kraft`, then `ECT 32 C`; chipboard by points) from the supplier that most
  items use, the die and print plate references, and the letter's notes as the customer-facing
  notes. A customer without item letters gets the item's, when nobody else has them.
- **Prices.** The letter's current price per quantity becomes the item's quantity breaks (at
  most 10), in the letter's unit (each, per thousand, per case). Prices in US dollars are
  left off the item. Every dated price on the letter, and the letter's own date for its current
  price, goes into the item's price history (`spec_price_history`), which the item screen shows
  with the customer's increases since.
- **AI notes.** What has no field of its own goes into the item's AI notes for the person
  checking it: which file gave what, when it was read from a docket and a letter, the quote number and date, the folder, CAD number, old stock-sheet number,
  cell layout, print colours, who the letter was for, the docket's comments, the style or board
  that could not be matched, and every problem the reader found.

Each item is loaded in its own savepoint, so one that fails is reported and the rest load. A
run that is repeated creates nothing twice: the items it made are then "already in RL One".
