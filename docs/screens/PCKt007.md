# PCKt007: Create Manual Invoice (And Despatch)

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKt007`
- Actions in the screen's JavaScript: `Create`, `Print`, `Update`, `ValidateCustCode`, `ValidateCustLed`, `ValidateDelseq`, `ValidateOrder`
- Confirm prompts: none
- Buttons: none
- Programs it links to: `PCKSERcustomer.exe`, `PCKm015a.exe`, `PCKt007a.exe`, `SERdedadd.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `screenmsg` | text |  |  |
| `custaddress` | textarea |  |  |
| `orddd` | text |  |  |
| `ordmm` | text |  |  |
| `ordyy` | text |  |  |
| `additembutton` | button |  |  |
| `updatebutton` | button |  |  |
| `printbutton` | button |  |  |
| `delseq` | text |  |  |
| `newdeladd` | button |  |  |
| `custledger` | text |  |  |
| `custcode` | text |  |  |
| `deladdress` | textarea |  |  |
| `narrative` | text |  |  |
| `haulier` | text |  |  |
| `custorder` | text |  |  |
| `ourorder` | text |  |  |
| `invbutton` | button |  |  |
| `invoiceonly` | checkbox |  |  |
| `despnote` | text |  |  |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `oneline`, `printid`, `focusfield`, `checkdate`, `searchflag`, `storeitem`, `autocall`, `printid2`, `invsexist`, `updatebuttonlit`, `invbuttonlit`, `printbuttonlit`, `additembuttonlit`, `newdeladdbuttonlit`, `convcode`, `mandespnote`, `usadate`

## Screen labels (visible text, truncated)

orderlineBOX - PCKt007   Item Product Description Price Per Quantity / / Create Manual Invoice And Despatch Address Customer Date Delivery Address No Customer Order Order No Narrative Haulier Items Invoice Only? Note No
