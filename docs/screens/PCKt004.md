# PCKt004: Despatch Order (per order line)

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKt004`
- Actions in the screen's JavaScript: `Display`, `Reprint`, `ValidateOrder`
- Confirm prompts: none
- Buttons: none
- Programs it links to: `PCKt001ec.exe`, `PCKt001h.exe`, `SERdeords.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `custledger` | text |  |  |
| `custcode` | text |  |  |
| `screenmsg` | text |  |  |
| `specref` | text |  |  |
| `specversion` | text |  |  |
| `styleno` | text |  |  |
| `flute` | text |  |  |
| `speclength` | text |  |  |
| `specwidth` | text |  |  |
| `specdepth` | text |  |  |
| `specflaps` | text |  |  |
| `speccustref` | text |  |  |
| `material` | text |  |  |
| `internalexternal` | select |  | I=Internal, E=External, B=Both, N=None |
| `custname` | text |  |  |
| `suppcode` | text |  |  |
| `suppledger` | text |  |  |
| `addbutton` | button |  |  |
| `salesorder` | text |  |  |
| `orderqty` | text |  |  |
| `totaldespqty` | text |  |  |
| `stitchglue` | select |  | S=Stitch, G=Glue, Both=Both, N=None |
| `salesitem` | text |  |  |
| `backbutton` | button |  |  |
| `deladdname` | text |  |  |
| `speclengthfrac` | select |  | .0000=", .0625=1/16", .1250=1/8", .1875=3/16", .2500=1/4", .3125=5/16", .3750=3/8", .4375=7/16", .5000=1/2", .5625=9/16", .6250=5/8", .6875=11/16", .7500=3/4", .8125=13/16", .8750=7/8" |
| `specwidthfrac` | select |  | .0000=", .0625=1/16", .1250=1/8", .1875=3/16", .2500=1/4", .3125=5/16", .3750=3/8", .4375=7/16", .5000=1/2", .5625=9/16", .6250=5/8", .6875=11/16", .7500=3/4", .8125=13/16", .8750=7/8" |
| `specdepthfrac` | select |  | .0000=", .0625=1/16", .1250=1/8", .1875=3/16", .2500=1/4", .3125=5/16", .3750=3/8", .4375=7/16", .5000=1/2", .5625=9/16", .6250=5/8", .6875=11/16", .7500=3/4", .8125=13/16", .8750=7/8" |
| `specflapsfrac` | select |  | .0000=", .0625=1/16", .1250=1/8", .1875=3/16", .2500=1/4", .3125=5/16", .3750=3/8", .4375=7/16", .5000=1/2", .5625=9/16", .6250=5/8", .6875=11/16", .7500=3/4", .8125=13/16", .8750=7/8" |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `wspecref`, `wspecversion`, `storekey`, `oneline`, `printid`, `reprintkey`, `ordercomp`, `ordertype`, `calledfrom`, `allowdelspec`, `backbuttonlit`, `addbuttonlit`, `imperial`, `impdecimal`

## Screen labels (visible text, truncated)

orderlineBOX - PCKt004   mm mm mm mm Internal External Both None Desp No Desp Date Desp Qty Nett Weight Gross Weight Narrative Reprint Stitch Glue Both None   Call Off Sales Orders - Despatches Deliver To Spec Ref Account Style Customer Reference Customer Name Length Width Height Flap Material Grade Supplier Closure Order/Despatched Qty Sales Order No Despatches For Order " 1/16" 1/8" 3/16" 1/4" 5/16" 3/8" 7/16" 1/2" 9/16" 5/8" 11/16" 3/4" 13/16" 7/8" 15/16" " 1/16" 1/8" 3/16" 1/4" 5/16" 3/8" 7/16" 1/2" 9/16" 5/8" 11/16" 3/4" 13/16" 7/8" 15/16" " 1/16" 1/8" 3/16" 1/4" 5/16" 3/8" 7/16" 1/2" 9/16" 5/8" 11/16" 3/4" 13/16" 7/8" 15/16" " 1/16" 1/8" 3/16" 1/4" 5/16" 3/8" 7/16" 1/2" 9/16" 5/8" 11/16" 3/4" 13/16" 7/8" 15/16"
