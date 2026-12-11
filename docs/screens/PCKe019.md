# PCKe019: Collection Schedule

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - pcke019`
- Actions in the screen's JavaScript: `ChangeSeqCust`, `ChangeSeqDue`, `ChangeSeqTrip`, `ChangeSeqZone`, `Display`, `Export`, `Filter`, `UpdateStatus`
- Confirm prompts: 'Update Amended Statuses?'
- Buttons: none
- Programs it links to: `PCKt006.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `screenmsg` | text |  |  |
| `poduedate` | text | 250 |  |
| `purchorderitem` | text | 250 |  |
| `supplier` | text | 250 |  |
| `soorderitem` | text | 250 |  |
| `customer` | text | 250 |  |
| `soduedate` | text | 250 |  |
| `orderstatus` | text | 250 |  |
| `custref` | text | 250 |  |
| `partno` | text | 250 |  |
| `despqty` | text | 250 |  |
| `pallets` | text | 250 |  |
| `sqm` | text | 250 |  |
| `trip` | text | 250 |  |
| `tripdate` | text | 250 |  |
| `displaybutton` | button |  |  |
| `duedd` | text |  |  |
| `duemm` | text |  |  |
| `dueyy` | text |  |  |
| `toduedd` | text |  |  |
| `toduemm` | text |  |  |
| `todueyy` | text |  |  |
| `changestatus` | select |  | On Order=On Order, Ready=Ready, Collected=Collected, Late=Late |
| `updatestatusbutton` | button |  |  |
| `displayonorder` | checkbox |  |  |
| `displayready` | checkbox |  |  |
| `displaycollected` | checkbox |  |  |
| `exportbutton` | button |  |  |
| `displaylate` | checkbox |  |  |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `showtable`, `tableorder` x250, `sub` x250, `tableitem` x250, `tablekey` x250, `colourkey` x250, `oneline`, `printid`, `checkdate`, `csvid`, `multifactories`, `storeorder`, `storecust`, `seqdir`, `storeitem`, `storesub`, `focusfield`, `displaybuttonlit`, `printbuttonlit`, `exportbuttonlit`, `checkdatetype`, `ourpcode`, `custpcode`, `ordersextracted`, `updatestatusbuttonlit`, `maxsub`, `usadate`

## Screen labels (visible text, truncated)

(labels only) orderlineBOX - pcke019   PO Date PO Number Supplier SO Number Customer SO Due PO Status Customer Reference Product Collection Qty Pallets SQM Trip Trip Date / / Purchase Delivery Schedule Orders Due For Delivery Between and / / On Order Ready Collected Late Display Orders With Status On Order Ready Collected Update Status To Late
