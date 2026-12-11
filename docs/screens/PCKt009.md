# PCKt009: Despatch By Customer

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKt009`
- Actions in the screen's JavaScript: `Balance`, `Despatch`, `Display`, `ValidateComplete`, `ValidateCustCode`, `ValidateCustOrd`, `ValidateCustomer`, `ValidateDelseq`, `ValidatePallets`, `ValidateQty`
- Confirm prompts: 'Create Balance Note For Listed Items?'; 'Despatch - Are You Sure?'; 'WARNING!! Changing Date May Affect Invoicing Reports - Are You Sure?'
- Buttons: none
- Programs it links to: `PCKSERcustomer.exe`, `PCKm012.exe`, `PCKt009a.exe`, `PCKt009x.exe`, `PCKt028.exe`, `SERdedadd.exe`, `SERpalletids.exe`, `SERuqlocnstock.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `screenmsg` | text |  |  |
| `despatchbutton` | button |  |  |
| `custname` | text |  |  |
| `custcode` | text |  |  |
| `narrative` | text |  |  |
| `haulier` | text |  |  |
| `extrabutton` | button |  |  |
| `delseq` | text |  |  |
| `delname` | text |  |  |
| `duedd` | text |  |  |
| `duemm` | text |  |  |
| `dueyy` | text |  |  |
| `nocompanyadd` | checkbox |  |  |
| `backbutton` | button |  |  |
| `despnote` | text |  |  |
| `duebydd` | text |  |  |
| `duebymm` | text |  |  |
| `duebyyy` | text |  |  |
| `balancebutton` | button |  |  |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `showtable`, `oneline`, `printid`, `searchflag`, `custledger`, `storekey`, `maxsub`, `focusfield`, `stocksysteminuse`, `storesub`, `palqty`, `nopals`, `dspq`, `checkdate`, `calledfrom`, `extracharges`, `datechangedok`, `backbuttonlit`, `extrabuttonlit`, `despatchbuttonlit`, `callinvoice`, `multistocklocns`, `multifactories`, `location`, `locnkey`, `locnpart`, `mandespnote`, `trip`, `convcode`, `datetype`, `draftnoteinuse`, `draftnote`, `balancebuttonlit`, `usebalance`, `usadate`, `storecustord`, `multilocnsdesp`, `custdespcharges`, `uselabelids`

## Screen labels (visible text, truncated)

orderlineBOX - PCKt009   Due Date Order No Del Add Customer Order Spec Ref Customer Reference Required Qty Despatch Qty No Of Pallets Comp / / Despatch Sales Orders By Customer Customer Delivery Address No Despatch Date Narrative Haulier No Company Details? Despatch Note No / / Due By
