# SAGESOPs001: Update Invoices (to Sage / accounts system)

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - SAGEsops001`
- Actions in the screen's JavaScript: `Refresh`, `Update`
- Confirm prompts: 'Update Sales Invoices To Accounts System?'
- Buttons: Submit Query
- Programs it links to: `SAGESOPS001a.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `invno` | text | 32 |  |
| `customer` | text | 32 |  |
| `despdate` | text | 32 |  |
| `invperiod` | text | 32 |  |
| `orderno` | text | 32 |  |
| `custorder` | text | 32 |  |
| `goodsval` | text | 32 |  |
| `vatval` | text | 32 |  |
| `invval` | text | 32 |  |
| `totinvval` | text |  |  |
| `updatebutton` | button |  |  |
| `matchperiod` | checkbox |  |  |
| `selordercompany` | select |  | = |

## Hidden inputs (state and flags)

`sub` x32, `tablekey` x32, `errormesg`, `oneline`, `storekey`, `printid`, `checkdate`, `firstkey`, `invseqcustlit`, `invseqdesplit`, `updatebuttonlit`, `multicompanies`, `csvid`

## Screen labels (visible text, truncated)

(labels only) orderlineBOX - SAGEsops001 Invoice No Customer Invoice Date Period Order No Customer Order Goods Value VAT Value Invoice Value Update Sales Invoices Total Invoice Value Current Period 04/2627 Only Update Where Period Matches
