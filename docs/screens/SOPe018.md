# SOPe018: Despatch History

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - SOPe018`
- Actions in the screen's JavaScript: `BatchReprint`, `Collect`, `Display`, `Export`, `Print`, `Reprint`, `ValidateCustomer`, `ValidateStyleno`
- Confirm prompts: none
- Buttons: none
- Programs it links to: `PCKSERcustomer.exe`, `PCKSERuqstyl.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `screenmsg` | text |  |  |
| `displaybutton` | button |  |  |
| `custcode` | text |  |  |
| `custname` | text |  |  |
| `fromdd` | text |  |  |
| `frommm` | text |  |  |
| `fromyy` | text |  |  |
| `todd` | text |  |  |
| `tomm` | text |  |  |
| `toyy` | text |  |  |
| `printbutton` | button |  |  |
| `valueorweight` | select |  | V=Value, W=Weight |
| `noteno` | text |  |  |
| `exportbutton` | button |  |  |
| `displaytype` | select |  | D=By Date, N=By Despatch Note, O=By Order No |
| `styleno` | text |  |  |
| `stylenodesc` | text |  |  |
| `selordercompany` | select |  | = |
| `lateonly` | checkbox |  |  |
| `reprintbutton` | button |  |  |
| `elo` | checkbox |  |  |
| `boughtin` | checkbox |  |  |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `showtable`, `oneline`, `printid`, `checkdate`, `custledger`, `searchflag`, `checkdatetype`, `csvid`, `displaybuttonlit`, `printbuttonlit`, `exportbuttonlit`, `valuelit`, `weightlit`, `bydatelit`, `bydespatchlit`, `byorderlit`, `flute`, `printnote`, `multicompanies`, `cursel`, `cursub`, `reprintbuttonlit`, `usadate`, `showcollected`, `curkey`, `maxsub`

## Screen labels (visible text, truncated)

(labels only) orderlineBOX - SOPe018   Desp Date Due Date Desp No Order No Customer Order Customer Customer Reference Product Desp Qty Description Batch Reprint Value Weight Despatch History By Date By Despatch Note By Order No Despatched Between Order No Despatch Note Customer Print To Style Late Deliveries Only? Print By Ontime/Early/Late Bought-In Only?
