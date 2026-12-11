# PCKt027: Draft Despatch

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKt009`
- Actions in the screen's JavaScript: `Despatch`, `ValidateComplete`, `ValidateCustCode`, `ValidateDelseq`, `ValidatePallets`, `ValidateQty`
- Confirm prompts: 'Despatch - Are You Sure?'; 'WARNING!! Changing Date May Affect Invoicing Reports - Are You Sure?'
- Buttons: none
- Programs it links to: `PCKSERcustomer.exe`, `PCKm012.exe`, `PCKt009a.exe`, `SERdedadd.exe`, `SERuqlocnstock.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `screenmsg` | text |  |  |
| `despatchbutton` | button |  |  |
| `custname` | text |  |  |
| `custcode` | text |  |  |
| `narrative` | text |  |  |
| `haulier` | text |  |  |
| `delseq` | text |  |  |
| `delname` | text |  |  |
| `duedd` | text |  |  |
| `duemm` | text |  |  |
| `dueyy` | text |  |  |
| `nocompanyadd` | checkbox |  |  |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `showtable`, `oneline`, `printid`, `searchflag`, `custledger`, `storekey`, `maxsub`, `focusfield`, `stocksysteminuse`, `storesub`, `palqty`, `nopals`, `dspq`, `checkdate`, `calledfrom`, `extracharges`, `datechangedok`, `backbuttonlit`, `extrabuttonlit`, `despatchbuttonlit`, `callinvoice`, `multistocklocns`, `multifactories`, `location`, `locnkey`, `locnpart`, `mandespnote`, `trip`, `convcode`, `usadate`

## Screen labels (visible text, truncated)

orderlineBOX - PCKt009   Due Date Order No Del Add Customer Order Customer Reference Spec Ref Required Qty Despatch Qty No Of Pallets Comp / / Draft Despatch Notes Customer Delivery Address No Despatch Date Narrative Haulier No Company Details?
