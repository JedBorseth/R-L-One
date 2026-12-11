# SOPe011: Customer Sales History

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: ``
- Actions in the screen's JavaScript: `CustOrder`, `Next`, `NextCust`, `Prev`, `PrevCust`, `SearchCust`, `ValidateCustomer`
- Confirm prompts: none
- Buttons: In Despatch, On Order, Sales Orders
- Programs it links to: `PCKSERcustomer.exe`, `SERdeords.exe`, `SERdwworder.exe`, `SOPe002.exe`, `SOPw004.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `norecs` | select |  | 010=10, 025=25, 050=50, 075=75, 100=100, 200=200, 500=500 |
| `custledger` | text |  |  |
| `custcode` | text |  |  |
| `custname` | text |  |  |
| `custaddress` | textarea |  |  |
| `telno` | text |  |  |
| `salesordersbutton` | button |  |  |
| `indespatchbutton` | button |  |  |
| `onorderbutton` | button |  |  |
| `custorder` | text |  |  |

## Hidden inputs (state and flags)

`startpoint`, `firstkey`, `lastkey`, `searchfield`, `prevrecs`, `morerecs`, `downpos`, `displaytype`, `searchitem`, `searchflag`, `buttonflag`, `storeinvtype`

## Screen labels (visible text, truncated)

Customer Sales History Type Item Reference Sales Order Cust Order Date Total Price VAT 10 25 50 75 100 200 500 Results Customer Address Telephone No. Cust Order
