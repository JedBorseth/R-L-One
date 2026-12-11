# PCKs025: Maintain Printed/Updated Invoices

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKs025`
- Actions in the screen's JavaScript: `CostPrice`, `CustOrder`, `Date`, `Narrative`, `Per`, `Price`, `VAT`, `ValidateInvoice`
- Confirm prompts: 'Amend Cost Price?'; 'Amend Customer Order?'; 'Amend Date?'; 'Amend Narrative?'; 'Amend Per?'; 'Amend Price?'; 'Amend VAT Code?'
- Buttons: none
- Programs it links to: `PCKs025p.exe`, `PCKt014.exe`, `SERdeinvc.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `custcode` | text |  |  |
| `custaddress` | textarea |  |  |
| `invno` | text |  |  |
| `narrative` | text |  |  |
| `haulier` | text |  |  |
| `invdd` | text |  |  |
| `invmm` | text |  |  |
| `invyy` | text |  |  |
| `deladdress` | textarea |  |  |
| `delseq` | text |  |  |
| `updatebutton` | button |  |  |
| `invstatus` | text |  |  |

## Hidden inputs (state and flags)

`errormesg`, `oneline`, `storeitemkey`, `returnerror`, `storekey`, `storeprice`, `storeorder`, `backbuttonlit`, `storecustorder`, `updatebuttonlit`, `stoppricechange`, `invseq`, `storeper`, `selordercompany`, `searchflag`, `iubkey`, `storevatcode`, `vatcode`

## Screen labels (visible text, truncated)

orderlineBOX - PCKs025   Item Product Customer Reference Order No Cust Order Quantity No Of Pallets Sales Price Per VAT Code VAT Rate Goods Value Cost Price / / Maintain Invoice Invoice No Invoice Date Customer Delivery Address No Narrative Haulier Items
