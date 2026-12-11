# PCKm012: Print Invoices (invoices awaiting printing)

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKm012`
- Actions in the screen's JavaScript: `Next`, `Prev`, `Print`, `PrintAll`, `Refresh`, `Refresh Seq`
- Confirm prompts: 'Print All Invoices - Are You Sure?'; 'Print Invoice - Are You Sure?'
- Buttons: Print All, Submit Query
- Programs it links to: `PCKm012a.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `customer` | text | 2 |  |
| `tableemail` | text | 2 |  |
| `invno` | text | 2 |  |
| `despdate` | text | 2 |  |
| `orderno` | text | 2 |  |
| `custorder` | text | 2 |  |
| `noitems` | text | 2 |  |
| `goodsval` | text | 2 |  |
| `chargeval` | text | 2 |  |
| `invval` | text | 2 |  |
| `totinvval` | text |  |  |
| `invseq` | select |  | C=Customer Sequence, D=Despatch No Sequence |
| `invdd` | text |  |  |
| `invyy` | text |  |  |
| `invmm` | text |  |  |
| `selordercompany` | select |  | = |
| `printbutton` | button |  |  |

## Hidden inputs (state and flags)

`sub` x2, `tablekey` x2, `errormesg`, `oneline`, `storekey`, `printid`, `checkdate`, `copyemail`, `firstkey`, `lastkey`, `morerecs`, `prevrecs`, `invseqcustlit`, `invseqdesplit`, `multicompanies`, `usadate`

## Screen labels (visible text, truncated)

(labels only) orderlineBOX - PCKm012 Customer Email Desp No Desp Date Order No Customer Order Items Goods Value Charge Value Invoice Value Print Customer Sequence Despatch No Sequence Invoices Awaiting Printing Total Invoice Value / / Invoice Date (Leave blank to use Despatch Date)
