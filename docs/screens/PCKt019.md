# PCKt019: Transfer Customer Location Stock

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `PCKp048`
- Actions in the screen's JavaScript: `Display`, `Update`, `ValidateCustomer`
- Confirm prompts: 'Transfer - Are You Sure?'
- Buttons: Submit Query
- Programs it links to: `PCKSERcustomer.exe`, `SERdbareas.exe`, `SERuqlocn.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `custledger` | text |  |  |
| `custname` | text |  |  |
| `custcode` | text |  |  |
| `displaybutton` | button |  |  |
| `fromarea` | text |  |  |
| `toarea` | text |  |  |
| `fromlocation` | text |  |  |
| `tolocation` | text |  |  |
| `updatebutton` | button |  |  |
| `location` | text |  |  |

## Hidden inputs (state and flags)

`errormesg`, `searchflag`, `focusfield`, `invalidrange`, `checkdate`, `printid`, `checkdatetype`, `displaybuttonlit`, `oneline`, `updatebuttonlit`, `showtable`

## Screen labels (visible text, truncated)

PCKp048   Customer Customer Stock Location Transfer Sales Area To Location To Customer Product Description Location Transfer To Stock Transfer To
