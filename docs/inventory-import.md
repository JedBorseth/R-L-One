# Loading stock from the accounting system

Before RL One, the accounting system (Sage 50) held the stock of everything bought: board, rolls,
pallets and supplies, with what each cost. The old system held finished goods, at no cost for its
board. `pnpm import:inventory` ([`import-inventory.ts`](../apps/server/src/import-inventory.ts),
[`inventory-import/`](../apps/server/src/inventory-import)) sets RL One's stock from a list taken
out of the accounting system. The list's quantity and cost win over what RL One has.

Finished goods the accounting system shows as none are not on the list, so RL One keeps its own.

## The list

A JSON file, checked against `StockList` in
[`StockList.ts`](../apps/server/src/inventory-import/StockList.ts):

```json
{
  "source": "Sage",
  "asOf": "2026-01-31",
  "items": [
    {
      "no": "ZZ1",
      "description": "48 x 96 ECT32 C",
      "quantity": 250,
      "unitCost": 1.25,
      "target": {
        "kind": "board", "grade": "ECT 32 C",
        "width16ths": 768, "length16ths": 1536, "stockSheet": true
      }
    }
  ]
}
```

It is live business data, and so is the program that makes it (it names real items): both stay
outside any repository, and the command refuses a list inside a git checkout.

The list is the whole of that source's stock, not a part of it: an item loaded before and missing
from a later list is emptied.

| `target.kind` | The part its stock goes on |
| --- | --- |
| `board` | The sheet of that grade, width and length, made if there is none. The same size the other way round is another sheet (its flutes run the other way), and the report says when RL One has it. `flute` lets a grade RL One lacks be added, with no price |
| `roll` | The roll of that grade and width, in pounds. The grade must be in Setup > Roll grades, for its basis weight: the import never guesses one |
| `item` | The finished item. Until RL One has an item of that number, its stock is held on a part named after the list's number (`SAGE ZZ1`), and the first load after the item is made moves it over |
| `part` | A part RL One already has, by its number (an empty pallet size). Never made |
| `other` | A part named after the list's number (tape, corner board), made if there is none |

Entries that are the same part (one sheet with two numbers) are added together, at the cost
between them.

An item may also carry the accounts the accounting system has it on, each optional:

```json
"accounts": { "asset": "ZZ1520", "revenue": "ZZ4010", "cost": "ZZ5010" }
```

They are kept as the item's own accounts (`item_accounts`, Setup > Codes > Income accounts), before its
style's. `revenue` is kept only when it is an income account code in RL One, so add those first. The
report lists the revenue accounts it did not know, two entries of one part that disagree (the first
is kept), and **every item whose account is not its style's**, for accounting to say which is right. A
list with no `accounts` changes none. The program that makes the list has to put them in: it is kept
outside this repository.

## What a load does

Everything runs in one transaction, through the stock ledger, as a user with no sign-in
(`inventory-import`). For each part:

- Stock over the list's quantity comes off the oldest pallets first; stock under it goes on a new
  pallet that names the list's numbers. What is allocated to jobs is never taken: a part with more
  allocated than the list has is left alone and reported.
- A pallet at another cost is taken out at the old cost and put back at the new one, as two
  movements, because stock is valued from its movements. With no cost on the list, pallets keep
  theirs.

`stock_import_items` records which part each entry went on and what was loaded, so loading again
is safe: the same list changes nothing, and a newer one changes what the first loaded. If a part's
stock is no longer what the last load left, staff have moved it since: it is left alone and
reported. `--overwrite-moved` sets it anyway.

The report gives the count and value of each outcome, and lists what someone must look at.
Every line goes to `inventory-report.csv` beside the list.

## Loading production

1. If the old system is being loaded again too ([old-system-import.md](old-system-import.md)), do
   that first: it puts board stock back to the old system's figures. Then load the inventory with
   `--overwrite-moved`.
2. Make a backup branch of production in Neon (`backup-before-inventory-import-<date>`).
3. `DATABASE_URL=<production URL> pnpm import:inventory --input <list> --dry-run --confirm-remote <host>`
   and read the report.
4. The same without `--dry-run`.

Once RL One is what the floor works from, its stock is the true one: do not load a list again.
