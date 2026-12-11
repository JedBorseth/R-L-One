# SOPe017: Delivery Requirements

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - SOPe017`
- Actions in the screen's JavaScript: `ChangeDir`, `Display`, `Export`, `Next`, `Note`, `Prev`, `Print`, `Update`, `ValidateCustomer`
- Confirm prompts: none
- Buttons: Print
- Programs it links to: `PCKSERcustomer.exe`, `PCKt001.exe`, `PCKt001pe.exe`, `PCKt004.exe`, `PCKt009.exe`, `PCKt014.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `screenmsg` | text |  |  |
| `displaybutton` | button |  |  |
| `fromduedd` | text |  |  |
| `fromduemm` | text |  |  |
| `fromdueyy` | text |  |  |
| `printbutton` | button |  |  |
| `orderval` | checkbox |  |  |
| `exportbutton` | button |  |  |
| `reporttype` | select |  | A=All Requirements, B=Where Despatch Note Not Printed, C=Where Despatch Not Confirmed |
| `selfactory` | select |  | = |
| `scheddd` | text |  |  |
| `schedmm` | text |  |  |
| `schedyy` | text |  |  |
| `updatebutton` | button |  |  |
| `custcode` | text |  |  |
| `custname` | text |  |  |
| `duedd` | text |  |  |
| `duemm` | text |  |  |
| `dueyy` | text |  |  |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `showtable`, `oneline`, `printid`, `checkdate`, `csvid`, `suppdesp`, `multifactories`, `storeorder`, `storecust`, `seqdir`, `firstkey`, `lastkey`, `morerecs`, `prevrecs`, `storeitem`, `storesub`, `focusfield`, `displaybuttonlit`, `printbuttonlit`, `exportbuttonlit`, `showorderval`, `sope017key`, `allowdateupdate`, `datetype`, `newdate`, `maxsub`, `updatebuttonlit`, `wspecref`, `wspecversion`, `storekey`, `custledger`, `searchflag`, `calloffyy`, `calloffmm`, `calloffdd`, `usadate`, `callspec`

## Screen labels (visible text, truncated)

(labels only) orderlineBOX - SOPe017   Date Note Order No Customer Order Account Customer Deliver To Del No PCode Customer Reference Product Description Quantity Pallets Reqd / /   All Requirements Where Despatch Note Not Printed Where Despatch Not Confirmed Delivery Requirements By Date Report Orders Due For Despatch Between Show Order Value RescheduleDate / / Customer / / And
