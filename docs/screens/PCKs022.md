# PCKs022: Amend Specification Customer

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKs004`
- Actions in the screen's JavaScript: `Update`, `ValidateCustomer`, `ValidateSpecref`
- Confirm prompts: 'Change Customer On Spec?'
- Buttons: Submit Query
- Programs it links to: `PCKSERcustomer.exe`, `PCKSERuqspec.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `updatebutton` | button |  |  |
| `specversion` | text |  |  |
| `specref` | text |  |  |
| `origcustcode` | text |  |  |
| `styleno` | text |  |  |
| `flute` | text |  |  |
| `speccustref` | text |  |  |
| `custcode` | text |  |  |
| `custname` | text |  |  |

## Hidden inputs (state and flags)

`errormesg`, `searchflag`, `focusfield`, `checkdate`, `deletebuttonlit`, `custledger`, `updatetype`

## Screen labels (visible text, truncated)

orderlineBOX - PCKs004 Change Specification Customer Spec Ref Customer Customer Reference Style New Customer
