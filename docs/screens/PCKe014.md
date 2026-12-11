# PCKe014: Delivery Schedule

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - pcke014`
- Actions in the screen's JavaScript: `ChangeSeqCust`, `ChangeSeqDue`, `ChangeSeqTrip`, `ChangeSeqZone`, `Display`, `Export`, `Print`, `Refresh`
- Confirm prompts: none
- Buttons: Print
- Programs it links to: `PCKmap.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `screenmsg` | text |  |  |
| `despdate` | text | 250 |  |
| `orderitem` | text | 250 |  |
| `customer` | text | 250 |  |
| `deliverto` | text | 250 |  |
| `postcode` | text | 250 |  |
| `zone` | text | 250 |  |
| `custref` | text | 250 |  |
| `partno` | text | 250 |  |
| `despqty` | text | 250 |  |
| `pallets` | text | 250 |  |
| `freestock` | text | 250 |  |
| `lastmc` | text | 250 |  |
| `trip` | text | 250 |  |
| `displaybutton` | button |  |  |
| `duedd` | text |  |  |
| `duemm` | text |  |  |
| `dueyy` | text |  |  |
| `printbutton` | button |  |  |
| `exportbutton` | button |  |  |
| `selfactory` | select |  | = |
| `toduedd` | text |  |  |
| `toduemm` | text |  |  |
| `todueyy` | text |  |  |
| `plannedtrip` | select |  | A=Planned Or Unplanned, P=Planned, U=Unplanned |
| `stock` | select |  | A=Sufficient or Insufficient, S=Sufficient, I=Insufficient |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `showtable`, `tableorder` x250, `sub` x250, `tableitem` x250, `oneline`, `printid`, `checkdate`, `csvid`, `multifactories`, `storeorder`, `storecust`, `seqdir`, `storeitem`, `storesub`, `focusfield`, `displaybuttonlit`, `printbuttonlit`, `exportbuttonlit`, `checkdatetype`, `ourpcode`, `custpcode`, `ordersextracted`, `usadate`

## Screen labels (visible text, truncated)

(labels only) orderlineBOX - pcke014   Date Order No Customer Deliver To Post Code Zone Customer Reference Product Quantity Pallets Reqd Stock Last MC Trip / / Delivery Schedule Orders Due For Delivery Between and / / Items With Trip Items With Stock Planned Or Unplanned Planned Unplanned Sufficient or Insufficient Sufficient Insufficient
