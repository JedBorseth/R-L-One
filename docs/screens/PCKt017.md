# PCKt017: Allocate PO Invoice

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKe007`
- Actions in the screen's JavaScript: `Allocate`, `Check`, `Delete`, `Next`, `Prev`, `ValidateSupplier`
- Confirm prompts: 'Clear Receipt From Allocation List?'
- Buttons: none
- Programs it links to: `PCKSERsupplier.exe`, `PCKe007.exe`, `PCKt001.exe`, `PCKt017d.exe`, `PCKt017s.exe`, `pckt017.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `suppname` | text |  |  |
| `suppcode` | text |  |  |
| `suppinvno` | text |  |  |
| `backbutton` | button |  |  |
| `allocatebutton` | button |  |  |
| `recdd` | text |  |  |
| `recmm` | text |  |  |
| `recyy` | text |  |  |
| `internalref` | text |  |  |
| `duedd` | text |  |  |
| `duemm` | text |  |  |
| `dueyy` | text |  |  |

## Hidden inputs (state and flags)

`errormesg`, `showtable`, `oneline`, `searchflag`, `suppledger`, `storekey`, `focusfield`, `storesub`, `storeorder`, `storespec`, `firstkey`, `prevrecs`, `lastkey`, `morerecs`, `storepoprog`, `calledprog`, `askallocate`, `checkdate`, `shownom`, `maxsub`, `showdue`, `datetype`, `usadate`

## Screen labels (visible text, truncated)

orderlineBOX - PCKe007 Allocate Purchase Invoices   Rec'd Order No Supp Adv No Product Description Del Qty Price Unit Del Value Inv Value Nom Supplier Supplier Invoice No Date / / Internal Ref / / Due
