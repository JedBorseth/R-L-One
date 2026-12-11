# PCKs005: Material Prices - Global Change

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKs005`
- Actions in the screen's JavaScript: `Update`, `ValidateSupplier`
- Confirm prompts: none
- Buttons: Submit Query
- Programs it links to: `PCKSERsupplier.exe`, `PCKSERuqmatp.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `rounding` | select |  | 1=Up To Next Pound, 2=To Nearest Pound, 3=None, 4=To Lowest Pound |
| `printbutton` | button |  |  |
| `frommaterial` | text |  |  |
| `tomaterial` | text |  |  |
| `suppcode` | text |  |  |
| `suppname` | text |  |  |
| `percentchange` | text |  |  |
| `incordec` | select |  | +=+ve, -=-ve |
| `processtype` | select |  | P=Print Only, U=Update and Print |
| `specialprices` | select |  | M=Board Prices Only, S=Special Board Prices Only?, B=Both Board And Special Prices |
| `recost` | checkbox |  |  |
| `raiseversion` | checkbox |  |  |

## Hidden inputs (state and flags)

`errormesg`, `searchflag`, `focusfield`, `invalidrange`, `printid`, `suppledger`, `printbuttonlit`, `roundinglit1`, `roundinglit2`, `roundinglit3`, `processtypelit1`, `processtypelit2`, `roundinglit4`, `boardspecialprices`

## Screen labels (visible text, truncated)

orderlineBOX - PCKs005 Up To Next Pound To Nearest Pound None To Lowest Pound +ve -ve Print Only Update and Print Material Prices - Global Change Material To Supplier Percentage Change Rounding Process Type Include Board Prices Only Special Board Prices Only? Both Board And Special Prices Recost Specs? Raise Version?
