# PCKt008: field inventory

Sanitized: field names, action names, prompts, visible labels and select options only, from opening the program with no action (read-only GET, 2026-12-11). No record values. Source for behaviour: docs/functional/03-purchasing-inventory.md.

## Actions (Action.value literals in the page script)

`ChangeRange`, `Export`, `InvNo`, `Next`, `OrderAckn`, `Prev`, `Refresh`, `Restart`, `ValidateSupplier`, `Value`

## Confirm / alert prompts

- Change Order Acknowledgment Status?

## Visible labels

Buyer; Customer; Description; Due Date; From; Inv Comp; Invoiced Value; Job No; Order No; Order Value; Ordered Date; Outstanding Only?; Product; Purchase Order Book; Quantity Due; Quantity Received; Received Value; Recpt Comp; Spec; Supplier

## Form fields

`checkdate` `checkdatetype` `csvid` `exportbutton` `exportbuttonlit` `findate` `invclass` `ordrange` `pobuyer` `pocustomer` `podate` `podelvalue` `podesc` `poduedate` `poexpvalue` `poinvvalue` `poitem` `pojobno` `poorderno` `popart` `poproduct` `poprog` `poqtydel` `poqtydue` `porder` `pospec` `pospecno` `posupplier` `restartbutton` `restartbuttonlit` `sagelink` `searchflag` `showunacknonly` `startdate` `startporder` `storeinvno` `storeitem` `storeorder` `storepoprog` `storespec` `storesuppcode` `storevalue` `sub` `suppcode` `suppledger` `unacknonly` `usadate` `wsfindd` `wsfinmm` `wsfinyy` `wsstartdd` `wsstartmm` `wsstartyy`

## Select options

- `ordrange`: 1 - RAW MATERIAL, 2 - OUT WORK, 3 - BOUGHT IN PARTS, 4 - SUNDRIES, ALL ORDERS
