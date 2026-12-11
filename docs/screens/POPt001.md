# POPt001: field inventory

Sanitized: field names, action names, prompts, visible labels and select options only, from opening the program with no action (read-only GET, 2026-12-11). No record values. Source for behaviour: docs/functional/03-purchasing-inventory.md.

## Actions (Action.value literals in the page script)

`Delete`, `New`, `NextSupplier`, `PrevSupplier`, `Refresh`, `SearchOrder`, `SearchSeq`, `SearchSupp`, `StdNarr`, `Update`, `ValidateOrder`, `ValidateOrdseq`, `ValidateSuppCode`, `ValidateSuppLed`

## Confirm / alert prompts

- Delete - Are You Sure?

## Visible labels

Maintain Purchase Orders; Manual Order; Narrative; Order Address; Order Address No; Order Date; Order No; Order Type; Originator; Supplier; Supplier Address

## Form fields

`calendar` `checkdate` `deletebutton` `deletebuttonlit` `focusfield` `itemflag` `manorder` `narrative` `newbutton` `newbuttonlit` `newdeladd` `ordaddress` `orddd` `ordermap` `ordmm` `ordrange` `ordtype` `ordtypeblit` `ordtypenlit` `ordtypeslit` `ordyy` `originator` `partflag` `partsbutton` `partsbuttonlit` `purchorder` `screenmsg` `searchflag` `seqmap` `seqno` `spinorder` `spinseq` `spinsupp` `stdnarrbutton` `stdnarrbuttonlit` `suppaddress` `suppcode` `suppledger` `suppmap` `updatebutton` `updatebuttonlit` `updatetype` `usadate` `whichfield`

## Select options

- `ordtype`: Stocked Parts - Finite, Stocked Parts - Blanket, Non-Stocked Parts
- `ordrange`: 1 - RAW MATERIAL, 2 - OUT WORK, 3 - BOUGHT IN PARTS, 4 - SUNDRIES
