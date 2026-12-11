# PCKs010: Supplier Prices - Global Change

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKp004`
- Actions in the screen's JavaScript: `Display`, `Next`, `Prev`, `Recalc`, `Update`, `ValidateSupplier`
- Confirm prompts: 'Update Prices - Are You Sure?'
- Buttons: none
- Programs it links to: `PCKSERsupplier.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `rounding` | select |  | 1=UP to Next Pound, 2=Nearest Pound, 3=None |
| `incordec` | select |  | +=+ve, -=-ve |
| `percentchange` | text |  |  |
| `suppcode` | text |  |  |
| `updatebutton` | button |  |  |
| `screenmsg` | text |  |  |
| `suppname` | text |  |  |
| `suppadd1` | text |  |  |
| `suppadd2` | text |  |  |
| `suppadd3` | text |  |  |
| `suppadd4` | text |  |  |
| `supppcode` | text |  |  |
| `recalcsell` | checkbox |  |  |
| `raiseversion` | checkbox |  |  |
| `unapproved` | checkbox |  |  |

## Hidden inputs (state and flags)

`focusfield`, `errormesg`, `suppledger`, `searchflag`, `wspecversion`, `wspecref`, `prevrecs`, `morerecs`, `oneline`, `firstkey`, `lastkey`, `updatetype`, `printid`, `updatebuttonlit`, `displaybuttonlit`, `extendedstatuses`

## Screen labels (visible text, truncated)

orderlineBOX - PCKp004 Spec Ref Customer Customer Reference Supplier Reference Quantity Unit Original Price New Price UP to Next Pound Nearest Pound None +ve -ve       Supplier Prices Change (BIPS) Rounding Supplier Percentage Change Recalc Sell Price Raise Spec Version Set as Unapproved?
