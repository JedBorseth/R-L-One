# PCKt013: Create Manual Credit

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKt013`
- Actions in the screen's JavaScript: `Create`, `Update`, `ValidateCustCode`, `ValidateCustLed`, `ValidateDelseq`
- Confirm prompts: none
- Buttons: Add Item, Create Note
- Programs it links to: `PCKSERcustomer.exe`, `PCKm015a.exe`, `PCKt013a.exe`, `SERdedadd.exe`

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
| `custorder` | text |  |  |
| `invno` | text |  |  |
| `creditref` | text |  |  |
| `returngoods` | checkbox |  |  |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `oneline`, `printid`, `focusfield`, `checkdate`, `searchflag`, `storeitem`, `convcode`, `autocall`, `printid2`, `invsexist`, `usadate`

## Screen labels (visible text, truncated)

orderlineBOX - PCKt013 Create Manual Credit Note Customer   Items Item Product Code Description Price Per Quantity Date Delivery Address No. Address Narrative Customer Order Invoice No Credit Reference Return Goods
