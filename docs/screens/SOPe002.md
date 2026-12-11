# SOPe002: Invoice/Credit Notes (display)

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `Display Invoices/Credit Notes - SOPe002`
- Actions in the screen's JavaScript: `CustOrder`, `Print`, `SearchInvno`
- Confirm prompts: none
- Buttons: Print Note
- Programs it links to: `SERdeinvc.exe`, `SOPe002a.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `custledger` | text |  |  |
| `custcode` | text |  |  |
| `custaddress` | textarea |  |  |
| `salesorder` | text |  |  |
| `custorder` | text |  |  |
| `invno` | text |  |  |
| `printbutton` | button |  |  |
| `narrative` | text |  |  |
| `haulier` | text |  |  |
| `stillagelit` | text |  |  |
| `stillage1` | text |  |  |
| `stillage2` | text |  |  |
| `stillage3` | text |  |  |
| `stillage4` | text |  |  |
| `stillagelit2` | text |  |  |
| `nostillages` | text |  |  |
| `invtype` | select |  | =Invoice, C=Credit Note |
| `invdd` | text |  |  |
| `invmm` | text |  |  |
| `invyy` | text |  |  |
| `grosswt` | text |  |  |
| `netwt` | text |  |  |
| `volume` | text |  |  |
| `backbutton` | button |  |  |
| `proformano` | text |  |  |
| `despatchno` | text |  |  |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `searchflag`, `itemflag`, `printid`, `storeinv`, `calledfrom`, `selpartno`, `selitem`, `packing`, `oneline`

## Screen labels (visible text, truncated)

Display Invoices/Credit Notes - SOPe002 Display Invoices/Credit Notes Customer Customer Order Sales Order No. Invoice/Credit No Type Item Part Number Quantity Price/Per Plussage Discount Sales Value VAT Value Notes Gross Weight Net Weight Volume Narrative Haulier Invoice Credit Note Date / / Invoiced On Despatched On
