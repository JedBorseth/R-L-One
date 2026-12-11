# PCKt031: Balance List

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKt009`
- Actions in the screen's JavaScript: `Balance`, `ValidateCustCode`, `ValidateCustomer`, `ValidateDelseq`, `ValidateQty`
- Confirm prompts: 'Print Balance List For Selected Items?'
- Buttons: none
- Programs it links to: `PCKSERcustomer.exe`, `SERdedadd.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `screenmsg` | text |  |  |
| `despatchbutton` | button |  |  |
| `custname` | text |  |  |
| `custcode` | text |  |  |
| `delseq` | text |  |  |
| `delname` | text |  |  |
| `duebydd` | text |  |  |
| `duebymm` | text |  |  |
| `duebyyy` | text |  |  |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `showtable`, `oneline`, `printid`, `searchflag`, `custledger`, `storekey`, `maxsub`, `focusfield`, `stocksysteminuse`, `storesub`, `dspq`, `calledfrom`, `despatchbuttonlit`, `multifactories`, `convcode`, `checkdate`, `usadate`

## Screen labels (visible text, truncated)

orderlineBOX - PCKt009   Due Date Order No Del Add Customer Order Customer Reference Spec Ref Required Qty Despatch Qty Create Balance List Customer Delivery Address No / / Due By Date
