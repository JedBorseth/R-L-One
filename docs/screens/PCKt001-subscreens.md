# PCKt001-subscreens

Spec sub-screens: notes/status (a), history (c), additional charges (dcp), manual scores (ds), customer special prices (dx), orders on spec (e), create order (eb), save/version (f), origination (o), samples (x).

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKt001a`

- Title: orderlineBOX - PCKt001a
- Actions in the page script: `Update`, `ValidateLostCode`
- Confirm prompts: -
- Programs it links to: `PCKSERdbcont`, `PCKSERuqlostrsn`, `PCKt001`, `PCKt001a`, `PCKt001h`
- Screen labels (in page order): Maintain Specifications - Notes | Spec Ref | Account | Style | Customer Reference | Customer Name | Deliver To | Length | Width | Height | Flap | Material Grade | Supplier | Closure | Material | Description | Status | Job Notes | Full Desc | Action Date | Contact | Internal | External | Additional Charges | Special Requirements | Comm. Code | Reason Lost

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `suppledger` | text | 2 |  |  |
| `custledger` | text | 2 | Y |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `specref` | text | 6 | Y |  |
| `specversion` | text | 3 | Y |  |
| `styleno` | text | 4 | Y |  |
| `flute` | text | 1 | Y |  |
| `speccustref` | text | 20 | Y |  |
| `material` | text | 20 | Y |  |
| `suppcode` | text | 10 | Y |  |
| `speclength` | text | 4 | Y |  |
| `specwidth` | text | 4 | Y |  |
| `specdepth` | text | 4 | Y |  |
| `specflaps` | text | 4 | Y |  |
| `stitchglue` | select |  |  | Stitch; Glue; Both; None; Either; Taped; Hot Glue |
| `internalexternal` | select |  |  | Internal; External; Both; None |
| `custname` | text | 35 | Y |  |
| `notes` | textarea |  |  |  |
| `actiondd` | text | 2 |  |  |
| `actionmm` | text | 2 |  |  |
| `actionyy` | text | 2 |  |  |
| `wspecref` | hidden |  |  |  |
| `wspecversion` | hidden |  |  |  |
| `checkdate` | hidden |  |  |  |
| `specstatus` | select |  |  | Unapproved; Approved; Pending; Live; Dead |
| `jobnotes` | textarea |  |  |  |
| `extjobnotes1` | textarea |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `extjobnotes2` | textarea |  |  |  |
| `contact` | text | 40 |  |  |
| `contkey` | hidden |  |  |  |
| `deladdname` | text | 35 | Y |  |
| `allowdelspec` | hidden |  |  |  |
| `specdesc` | textarea |  | Y |  |
| `specmaterial` | text | 40 |  |  |
| `headerbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `reqnotes` | textarea |  |  |  |
| `crminuse` | hidden |  |  |  |
| `enqmode` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comcode` | text | 19 |  |  |
| `lostcode` | text | 4 |  |  |
| `desc` | text | 40 |  |  |
| `searchflag` | hidden |  |  |  |
| `usadate` | hidden |  |  |  |
| `gs1inuse` | hidden |  |  |  |
| `gs1itemref` | text | 3 | Y |  |
| `fullcustref` | text | 80 |  |  |
| `usefulldesc` | hidden |  |  |  |
| `impdecimal` | hidden |  |  |  |

Buttons: `headerbutton`, `updatebutton`

## Page `PCKt001c`

- Title: orderlineBOX - PCKt001c
- Actions in the page script: -
- Confirm prompts: -
- Programs it links to: `PCKt001`, `PCKt001c`, `PCKt001ca`, `PCKt001h`
- Screen labels (in page order): Closure | Supplier | Material Grade | Flap | Height | Width | Length | Version | User | Date | Notes | Quantity | Board Cost/Each | Board Cost | Total Cost | Margin % | Selling Price | Unit | Stock | MIKE | EAC | Spec Ref | Account | Style | Customer Reference | Customer Name | Deliver To | Maintain Specifications - History | History | Material | Description

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `specref` | text | 6 | Y |  |
| `specversion` | text | 3 | Y |  |
| `styleno` | text | 6 | Y |  |
| `flute` | text | 1 | Y |  |
| `speccustref` | text | 20 | Y |  |
| `material` | text | 20 | Y |  |
| `suppcode` | text | 10 | Y |  |
| `speclength` | text | 4 | Y |  |
| `specwidth` | text | 4 | Y |  |
| `specdepth` | text | 4 | Y |  |
| `specflaps` | text | 4 | Y |  |
| `internalexternal` | select |  |  | Internal; External; Both; None |
| `stitchglue` | select |  |  | Stitch; Glue; Both; None; Either; Taped; Hot Glue |
| `tablenote` | text | 40 | Y |  |
| `sub` | hidden |  |  |  |
| `tableqty` | text | 8 | Y |  |
| `tableboardcosteach` | text | 10 | Y |  |
| `tableboardcost` | text | 10 | Y |  |
| `tablecost` | text | 10 | Y |  |
| `tableallow` | text | 4 | Y |  |
| `tableapproved` | text | 10 | Y |  |
| `custname` | text | 35 | Y |  |
| `wspecversion` | hidden |  |  |  |
| `wspecref` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `deladdname` | text | 35 | Y |  |
| `allowdelspec` | hidden |  |  |  |
| `suppledger` | text | 2 |  |  |
| `custledger` | text | 2 | Y |  |
| `headerbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `auditbuttonlit` | hidden |  |  |  |
| `specdesc` | textarea |  | Y |  |
| `specmaterial` | text | 40 |  |  |
| `enqmode` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `impdecimal` | hidden |  |  |  |

Buttons: `headerbutton`, `auditbutton`

## Page `PCKt001dcp`

- Title: orderlineBOX - PCKt001dcp
- Actions in the page script: `ChangePrice`, `ChangeUnit`, `ChangeValue1`, `ChangeValue10`, `ChangeValue2`, `ChangeValue3`, `ChangeValue4`, `ChangeValue5`, `ChangeValue6`, `ChangeValue7`, `ChangeValue8`, `ChangeValue9`, `Update`
- Confirm prompts: -
- Programs it links to: `PCKt001d`, `PCKt001dbip`, `PCKt001dcp`, `PCKt001h`
- Screen labels (in page order): Closure | Supplier | Material Grade | Flap | Height | Width | Length | Quantity | ft² | lbs | Pallets | Description | Default Price | Unit | Price | Maintain Specifications - Additional Costs | Deliver To | Spec Ref | Account | Style | Customer Reference | Customer Name | Material

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `specref` | text | 6 | Y |  |
| `specversion` | text | 3 | Y |  |
| `styleno` | text | 6 | Y |  |
| `flute` | text | 1 | Y |  |
| `speccustref` | text | 20 | Y |  |
| `material` | text | 20 | Y |  |
| `suppcode` | text | 10 | Y |  |
| `speclength` | text | 4 | Y |  |
| `specwidth` | text | 4 | Y |  |
| `specdepth` | text | 4 | Y |  |
| `specflaps` | text | 4 | Y |  |
| `internalexternal` | select |  |  | Internal; External; Both; None |
| `stitchglue` | select |  |  | Stitch; Glue; Both; None; Either; Taped; Hot Glue |
| `wspecref` | hidden |  |  |  |
| `wspecversion` | hidden |  |  |  |
| `selsub` | hidden |  |  |  |
| `tableqty1` | text | 8 | Y |  |
| `tableqty2` | text | 8 | Y |  |
| `tableqty3` | text | 8 | Y |  |
| `tableqty4` | text | 8 | Y |  |
| `tableqty5` | text | 8 | Y |  |
| `tableqty6` | text | 8 | Y |  |
| `tableqty7` | text | 8 | Y |  |
| `tableqty8` | text | 8 | Y |  |
| `tableqty9` | text | 8 | Y |  |
| `tableqty10` | text | 8 | Y |  |
| `tablesqm1` | text | 8 | Y |  |
| `tablesqm2` | text | 8 | Y |  |
| `tablesqm3` | text | 8 | Y |  |
| `tablesqm4` | text | 8 | Y |  |
| `tablesqm5` | text | 8 | Y |  |
| `tablesqm6` | text | 8 | Y |  |
| `tablesqm7` | text | 8 | Y |  |
| `tablesqm8` | text | 8 | Y |  |
| `tablesqm9` | text | 9 | Y |  |
| `tablesqm10` | text | 8 | Y |  |
| `tablekgs1` | text | 8 | Y |  |
| `tablekgs2` | text | 8 | Y |  |
| `tablekgs3` | text | 8 | Y |  |
| `tablekgs4` | text | 8 | Y |  |
| `tablekgs5` | text | 8 | Y |  |
| `tablekgs6` | text | 8 | Y |  |
| `tablekgs7` | text | 8 | Y |  |
| `tablekgs8` | text | 8 | Y |  |
| `tablekgs9` | text | 8 | Y |  |
| `tablekgs10` | text | 8 | Y |  |
| `tablepallets1` | text | 8 | Y |  |
| `tablepallets2` | text | 8 | Y |  |
| `tablepallets3` | text | 8 | Y |  |
| `tablepallets4` | text | 8 | Y |  |
| `tablepallets5` | text | 8 | Y |  |
| `tablepallets6` | text | 8 | Y |  |
| `tablepallets7` | text | 8 | Y |  |
| `tablepallets8` | text | 8 | Y |  |
| `tablepallets9` | text | 8 | Y |  |
| `tablepallets10` | text | 8 | Y |  |
| `custname` | text | 35 | Y |  |
| `qtysub` | hidden |  |  |  |
| `no1class` | hidden |  |  |  |
| `no2class` | hidden |  |  |  |
| `no3class` | hidden |  |  |  |
| `no4class` | hidden |  |  |  |
| `no5class` | hidden |  |  |  |
| `no6class` | hidden |  |  |  |
| `returnerror` | hidden |  |  |  |
| `focussub` | hidden |  |  |  |
| `updated` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `currencyinuse` | hidden |  |  |  |
| `importsub` | hidden |  |  |  |
| `exchrate` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `no7class` | hidden |  |  |  |
| `no8class` | hidden |  |  |  |
| `no9class` | hidden |  |  |  |
| `no10class` | hidden |  |  |  |
| `deladdname` | text | 35 | Y |  |
| `allowdelspec` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `custledger` | text | 2 | Y |  |
| `suppledger` | text | 2 |  |  |
| `specdesc` | textarea |  | Y |  |
| `specmaterial` | text | 40 |  |  |
| `enqmode` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `bipquotations` | hidden |  |  |  |
| `impdecimal` | hidden |  |  |  |

Repeated (table) columns: `tablecharge` (text x7), `sub` (hidden x7), `priceclass` (hidden x7), `tableprice` (text x7), `tableunit` (text x7), `tableratelit` (hidden x7), `tablevalue1` (text x7), `tableclass1` (hidden x7), `tablevalue2` (text x7), `tableclass2` (hidden x7), `tablevalue3` (text x7), `tableclass3` (hidden x7), `tablevalue4` (text x7), `tableclass4` (hidden x7), `tablevalue5` (text x7), `tableclass5` (hidden x7), `tablevalue6` (text x7), `tableclass6` (hidden x7), `tablevalue7` (text x7), `tableclass7` (hidden x7), `tablevalue8` (text x7), `tableclass8` (hidden x7), `tablevalue9` (text x7), `tableclass9` (hidden x7), `tablevalue10` (text x7), `tableclass10` (hidden x7)

Buttons: `backbutton`, `updatebutton`

## Page `PCKt001ds`

- Title: orderlineBOX - PCKt001ds
- Actions in the page script: `UpdateScores`
- Confirm prompts: Update Scores - Are You Sure?
- Programs it links to: `PCKt001d`, `PCKt001ds`, `PCKt001h`
- Screen labels (in page order): Account | Style | Spec. Ref. | Customer Ref. | Material Grade | Supplier | Length | Breadth | Height | Flaps | Closure | Component Sizes | Customer Name | Scores | 1st Way | 2nd Way | Deliver To | Material | Description | Maintain Specifications - Scores

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `custledger` | text | 2 | Y |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `specref` | text | 6 | Y |  |
| `specversion` | text | 3 | Y |  |
| `styleno` | text | 6 | Y |  |
| `flute` | text | 1 | Y |  |
| `speccustref` | text | 20 | Y |  |
| `material` | text | 20 | Y |  |
| `suppcode` | text | 10 | Y |  |
| `suppledger` | text | 2 |  |  |
| `speclength` | text | 4 | Y |  |
| `specwidth` | text | 4 | Y |  |
| `specdepth` | text | 4 | Y |  |
| `specflaps` | text | 4 | Y |  |
| `internalexternal` | select |  |  | Internal; External; Both; None |
| `stitchglue` | select |  |  | Stitch; Glue; Both; None; Either; Taped; Hot Glue |
| `wspecref` | hidden |  |  |  |
| `wspecversion` | hidden |  |  |  |
| `compdesc1` | text | 30 |  |  |
| `compdesc2` | text | 30 |  |  |
| `compdesc3` | text | 30 |  |  |
| `compwidth1` | text | 4 | Y |  |
| `compwidth2` | text | 4 | Y |  |
| `compwidth3` | text | 4 | Y |  |
| `complength1` | text | 4 | Y |  |
| `complength2` | text | 4 | Y |  |
| `complength3` | text | 4 | Y |  |
| `oneline` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `comp1score1` | text | 4 |  |  |
| `comp1score2` | text | 4 |  |  |
| `comp1score3` | text | 4 |  |  |
| `comp1score4` | text | 4 |  |  |
| `comp1score5` | text | 4 |  |  |
| `comp1noscores` | hidden |  |  |  |
| `comp2noscores` | hidden |  |  |  |
| `comp3noscores` | hidden |  |  |  |
| `manualscores` | hidden |  |  |  |
| `comp1score6` | text | 4 |  |  |
| `comp1score7` | text | 4 |  |  |
| `comp1score8` | text | 4 |  |  |
| `comp1score9` | text | 4 |  |  |
| `comp1score10` | text | 4 |  |  |
| `comp12ndnoscores` | hidden |  |  |  |
| `comp22ndnoscores` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `comp12ndscore1` | text | 4 |  |  |
| `comp12ndscore2` | text | 4 |  |  |
| `comp12ndscore3` | text | 4 |  |  |
| `comp12ndscore4` | text | 4 |  |  |
| `comp12ndscore5` | text | 4 |  |  |
| `comp12ndscore6` | text | 4 |  |  |
| `comp12ndscore7` | text | 4 |  |  |
| `comp12ndscore8` | text | 4 |  |  |
| `comp12ndscore9` | text | 4 |  |  |
| `comp12ndscore10` | text | 4 |  |  |
| `comp2score1` | text | 4 |  |  |
| `comp2score2` | text | 4 |  |  |
| `comp2score3` | text | 4 |  |  |
| `comp2score4` | text | 4 |  |  |
| `comp2score5` | text | 4 |  |  |
| `comp2score6` | text | 4 |  |  |
| `comp2score7` | text | 4 |  |  |
| `comp2score8` | text | 4 |  |  |
| `comp2score9` | text | 4 |  |  |
| `comp2score10` | text | 4 |  |  |
| `comp22ndscore1` | text | 4 |  |  |
| `comp22ndscore2` | text | 4 |  |  |
| `comp22ndscore3` | text | 4 |  |  |
| `comp22ndscore4` | text | 4 |  |  |
| `comp22ndscore5` | text | 4 |  |  |
| `comp22ndscore6` | text | 4 |  |  |
| `comp22ndscore7` | text | 4 |  |  |
| `comp22ndscore8` | text | 4 |  |  |
| `comp22ndscore9` | text | 4 |  |  |
| `comp22ndscore10` | text | 4 |  |  |
| `comp3score1` | text | 4 |  |  |
| `comp3score2` | text | 4 |  |  |
| `comp3score3` | text | 4 |  |  |
| `comp3score4` | text | 4 |  |  |
| `comp3score5` | text | 4 |  |  |
| `comp3score6` | text | 4 |  |  |
| `comp3score7` | text | 4 |  |  |
| `comp3score8` | text | 4 |  |  |
| `comp3score9` | text | 4 |  |  |
| `comp3score10` | text | 4 |  |  |
| `comp32ndscore1` | text | 4 |  |  |
| `comp32ndscore2` | text | 4 |  |  |
| `comp32ndscore3` | text | 4 |  |  |
| `comp32ndscore4` | text | 4 |  |  |
| `comp32ndscore5` | text | 4 |  |  |
| `comp32ndscore6` | text | 4 |  |  |
| `comp32ndscore7` | text | 4 |  |  |
| `comp32ndscore8` | text | 4 |  |  |
| `comp32ndscore9` | text | 4 |  |  |
| `comp32ndscore10` | text | 4 |  |  |
| `comp32ndnoscores` | hidden |  |  |  |
| `deladdname` | text | 35 | Y |  |
| `allowdelspec` | hidden |  |  |  |
| `returnaction` | hidden |  |  |  |
| `specdesc` | textarea |  | Y |  |
| `specmaterial` | text | 40 |  |  |
| `divstyletype` | hidden |  |  |  |
| `enqmode` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp1score1frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp1score2frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp1score3frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp1score4frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp1score5frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp1score6frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp1score7frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp1score8frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp1score9frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp1score10frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp12ndscore1frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp12ndscore2frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp12ndscore3frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp12ndscore4frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp12ndscore5frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp12ndscore6frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp12ndscore7frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp12ndscore8frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp12ndscore9frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp12ndscore10frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp2score1frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp2score2frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp2score3frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp2score4frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp2score5frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp2score6frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp2score7frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp2score8frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp2score9frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp2score10frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp22ndscore1frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp22ndscore2frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp22ndscore3frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp22ndscore4frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp22ndscore5frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp22ndscore6frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp22ndscore7frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp22ndscore8frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp22ndscore9frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp22ndscore10frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp3score1frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp3score2frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp3score3frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp3score4frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp3score5frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp3score6frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp3score7frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp3score8frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp3score9frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp3score10frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp32ndscore1frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp32ndscore2frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp32ndscore3frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp32ndscore4frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp32ndscore5frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp32ndscore6frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp32ndscore7frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp32ndscore8frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp32ndscore9frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp32ndscore10frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `complength1frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `compwidth1frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `complength2frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `compwidth2frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `complength3frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `compwidth3frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `compdesc4` | text | 30 |  |  |
| `compwidth4` | text | 4 | Y |  |
| `complength4` | text | 4 | Y |  |
| `comp4score1` | text | 4 |  |  |
| `comp4score2` | text | 4 |  |  |
| `comp4score3` | text | 4 |  |  |
| `comp4score4` | text | 4 |  |  |
| `comp4score5` | text | 4 |  |  |
| `comp4score6` | text | 4 |  |  |
| `comp4score7` | text | 4 |  |  |
| `comp4score8` | text | 4 |  |  |
| `comp4score9` | text | 4 |  |  |
| `comp4score10` | text | 4 |  |  |
| `comp42ndscore1` | text | 4 |  |  |
| `comp42ndscore2` | text | 4 |  |  |
| `comp42ndscore3` | text | 4 |  |  |
| `comp42ndscore4` | text | 4 |  |  |
| `comp42ndscore5` | text | 4 |  |  |
| `comp42ndscore6` | text | 4 |  |  |
| `comp42ndscore7` | text | 4 |  |  |
| `comp42ndscore8` | text | 4 |  |  |
| `comp42ndscore9` | text | 4 |  |  |
| `comp42ndscore10` | text | 4 |  |  |
| `comp42ndnoscores` | hidden |  |  |  |
| `comp4noscores` | hidden |  |  |  |
| `impdecimal` | hidden |  |  |  |

Buttons: `headerbutton`, `scoresbutton`

## Page `PCKt001dx`

- Title: 
- Actions in the page script: `Refresh`
- Confirm prompts: -
- Programs it links to: `PCKt001dx`, `PCKt001dxa`
- Screen labels (in page order): Customer | Name | Customer Reference | Price/Per | Currency | Live | ZZTEST | ZZ TEST – DELETE ME | API TEST DELETE ME | GBP | Customer Special Prices | Product

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `partno` | text | 20 | Y |  |
| `partdesc` | text | 40 | Y |  |
| `returnerror` | hidden |  |  |  |
| `storekey` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `addbuttonlit` | hidden |  |  |  |
| `enqmode` | hidden |  |  |  |

Repeated (table) columns: `tablekey` (hidden x2), `custcode` (hidden x2), `sub` (hidden x2)

Buttons: `addbutton`, `backbutton`

## Page `PCKt001e`

- Title: orderlineBOX - PCKt001e
- Actions in the page script: `Acknowledgement`, `Board`, `Job`, `Outstanding`, `ProForma`, `UntickBoard`, `UntickJob`
- Confirm prompts: Order Already Sent Via EDI - Continue? | Unapproved Proforma - Continue? | Untick Printed Flag?
- Programs it links to: `PCKt001`, `PCKt001e`, `PCKt001ea`, `PCKt001eap`, `PCKt001eax`, `PCKt001eb`, `PCKt001ebp`, `PCKt001ebx`, `PCKt001ed`, `PCKt001ej`, `PCKt001ejm`, `PCKt001el`, `PCKt001er`, `PCKt001h`, `PCKt001s`, `PCKt014`, `PCKt035`, `PCKz002`, `SOPe002`
- Screen labels (in page order): Length | Width | Height | Flap | Material Grade | Supplier | Closure | Spec Vers | Order No. | Add | Type | Customer Order | Ordered Date | Required Date | Order Qty | Despatch Qty | Price | Unit | Board Order | Prt Board | Prt Ackn | Job Stat | Prt Labs | Desp | Comp | Last Invoice | S/W | EAC | Spec Ref | Account | Style | Customer Reference | Customer Name | Deliver To | Maintain Specifications - Sales Orders | Stock | Orders | Material | Description | Outstanding Only?

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `custledger` | text | 2 | Y |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `specref` | text | 6 | Y |  |
| `specversion` | text | 3 | Y |  |
| `styleno` | text | 6 | Y |  |
| `flute` | text | 1 | Y |  |
| `speccustref` | text | 20 | Y |  |
| `material` | text | 20 | Y |  |
| `suppcode` | text | 10 | Y |  |
| `suppledger` | text | 2 |  |  |
| `speclength` | text | 4 | Y |  |
| `specwidth` | text | 4 | Y |  |
| `specdepth` | text | 4 | Y |  |
| `specflaps` | text | 4 | Y |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `internalexternal` | select |  |  | Internal; External; Both; None |
| `stitchglue` | select |  |  | Stitch; Glue; Both; None; Either; Taped; Hot Glue |
| `wspecref` | hidden |  |  |  |
| `wspecversion` | hidden |  |  |  |
| `storekey` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `oneline` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `storeinvoice` | hidden |  |  |  |
| `stockinuse` | hidden |  |  |  |
| `storeboardorder` | hidden |  |  |  |
| `storeproforma` | hidden |  |  |  |
| `viewstock` | hidden |  |  |  |
| `accountclear` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `nonstockedporders` | hidden |  |  |  |
| `boughtin` | hidden |  |  |  |
| `stockqty` | text | 9 | Y |  |
| `prevstockqty` | text | 9 | Y |  |
| `showdoc1` | hidden |  |  |  |
| `partno` | hidden |  |  |  |
| `maxsub` | hidden |  |  |  |
| `specstatus` | hidden |  |  |  |
| `allowdelspec` | hidden |  |  |  |
| `deladdname` | text | 35 | Y |  |
| `sample` | hidden |  |  |  |
| `addbuttonlit` | hidden |  |  |  |
| `headerbuttonlit` | hidden |  |  |  |
| `samplebuttonlit` | hidden |  |  |  |
| `ordertype` | hidden |  |  |  |
| `showdoc2` | hidden |  |  |  |
| `showdoc3` | hidden |  |  |  |
| `specdesc` | textarea |  | Y |  |
| `specmaterial` | text | 40 |  |  |
| `enqmode` | hidden |  |  |  |
| `allowuntick` | hidden |  |  |  |
| `storeediadd` | hidden |  |  |  |
| `storeemailadd` | hidden |  |  |  |
| `smtpinuse` | hidden |  |  |  |
| `storeedisent` | hidden |  |  |  |
| `storeprofunapproved` | hidden |  |  |  |
| `ediid` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `storewoexists` | hidden |  |  |  |
| `showboardref` | hidden |  |  |  |
| `outstanding` | checkbox |  |  |  |
| `showquality` | hidden |  |  |  |
| `qualitybuttonlit` | hidden |  |  |  |
| `loadbuttonlit` | hidden |  |  |  |
| `merlinmesg` | hidden |  |  |  |
| `impdecimal` | hidden |  |  |  |
| `namekey` | hidden |  |  |  |

Repeated (table) columns: `tablecustref` (text x10), `sub` (hidden x10), `tableorderno` (hidden x10), `tableline` (hidden x10), `orderkey` (hidden x10), `boardorder` (hidden x10), `boardclass` (hidden x10), `tableworderno` (hidden x10), `orderlate` (hidden x10), `tableediadd` (hidden x10), `tablesalesadd` (hidden x10), `tableboardadd` (hidden x10), `tableedisent` (hidden x10), `tableprofunapproved` (hidden x10), `woexists` (hidden x10), `custref` (hidden x10), `tablesuppnamekey` (hidden x10), `tablecustnamekey` (hidden x10), `tableproforma` (hidden x10), `tableinvoice` (hidden x10)

Buttons: `headerbutton`, `addbutton`, `samplebutton`, `qualitybutton`, `loadbutton`

## Page `PCKt001eb`

- Title: orderlineBOX - PCKt001eb
- Actions in the page script: `CheckAvailability`, `CheckCreditLimit`, `QtySelected`, `Refresh`, `Update`, `ValidateBoardPrice`, `ValidateBoardQty`, `ValidateCompDim1`, `ValidateCompDim2`, `ValidateCompNoSheets`, `ValidateDelseq`, `ValidateFactory`, `ValidateManorderno`, `ValidateManporderno`, `ValidateMaterial`, `ValidateOrder`, `ValidateOrderPrice`, `ValidateQty`, `ValidateSupplier`
- Confirm prompts: WARNING Zero Order Price - Are You Sure?
- Programs it links to: `PCKSERboard`, `PCKSERboardsupps`, `PCKSERdescfile`, `PCKSERuqmatp`, `PCKe008`, `PCKm015a`, `PCKt001e`, `PCKt001eb`, `PCKt001ejn`, `PCKt001en`, `PCKt001es`, `PCKt001ex`, `PCKt001h`, `PCKt001z`, `SERdedadd`, `SERdwpopord`, `STKe002`, `UTLm005x`
- Screen labels (in page order): Create Order | Length | Width | Height | Flap | Material Grade | Supplier | Closure | Create Board Order | Board Quantity | Board Supplier | Board Order Ref | Board Required Date | Board Price (THO) | Board Price (1000ft²) | Delivery Address | Board Grade | Scores? | Printed? | ft² | No | No Of Sheets | W | L | Stock | Call Off | Maintain Specifications - Add Sales Order | Spec Ref | Account | Style | Customer Reference | Customer Name | Deliver To | Description | Material | Pro Forma Invoice? | Delivery Address No | Customer Order | Order Qty | Due Date | Price | *** Use Stock Board *** | Factory | Plan Date | Create Component Orders | Proforma Uplift % | Delivery Ref | Exact Qty | Disposable Pallets

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `salescurrcode` | text | 3 |  |  |
| `deladdname` | text | 35 | Y |  |
| `allowdelspec` | hidden |  |  |  |
| `selfactoryname` | text | 30 | Y |  |
| `selfactory` | text | 3 |  |  |
| `multifactories` | hidden |  |  |  |
| `salesordertype` | select |  |  | Sales and Works; Works Only; Sales Only |
| `boardpricelocal` | text | 10 | Y |  |
| `currcode` | text | 3 |  |  |
| `orderpricelocal` | text | 10 | Y |  |
| `custledger` | text | 2 | Y |  |
| `manorderno` | text | 8 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `specref` | text | 6 | Y |  |
| `specversion` | text | 3 | Y |  |
| `styleno` | text | 4 | Y |  |
| `flute` | text | 1 | Y |  |
| `speccustref` | text | 20 | Y |  |
| `orderqtyselect` | select |  |  | 500; 1000 |
| `applydel` | hidden |  |  |  |
| `altstockused` | hidden |  |  |  |
| `minqty` | hidden |  |  |  |
| `manorder` | hidden |  |  |  |
| `extracharges` | hidden |  |  |  |
| `sample` | hidden |  |  |  |
| `matsuppcode` | text | 10 | Y |  |
| `matsuppledger` | text | 2 |  |  |
| `dmaterialgrade` | text | 20 | Y |  |
| `speclength` | text | 4 | Y |  |
| `specwidth` | text | 4 | Y |  |
| `specdepth` | text | 4 | Y |  |
| `specflaps` | text | 4 | Y |  |
| `wspecref` | hidden |  |  |  |
| `wspecversion` | hidden |  |  |  |
| `internalexternal` | select |  |  | Internal; External; Both; None |
| `stitchglue` | select |  |  | Stitch; Glue; Both; None; Either; Taped; Hot Glue |
| `suppcode` | text | 10 |  |  |
| `orddd` | text | 2 |  |  |
| `ordmm` | text | 2 |  |  |
| `ordyy` | text | 2 |  |  |
| `boardqty` | text | 8 |  |  |
| `boardprice` | text | 10 |  |  |
| `boardsqm` | text | 8 | Y |  |
| `printscores` | checkbox |  |  |  |
| `showprintscores` | hidden |  |  |  |
| `narrative` | hidden |  |  |  |
| `salescurrencyinuse` | hidden |  |  |  |
| `exportflag` | hidden |  |  |  |
| `exchrate` | hidden |  |  |  |
| `exchratelit` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `printedboard` | checkbox |  |  |  |
| `allowprintedboard` | hidden |  |  |  |
| `suppname` | text | 35 |  |  |
| `material` | text | 20 |  |  |
| `boardorderref` | text | 15 |  |  |
| `podeladdress` | select |  |  | Company Address; Customer Delivery Address; Blank Address; Outwork Address |
| `orderref` | text | 20 |  |  |
| `orderqty` | text | 8 |  |  |
| `orderprice` | text | 10 |  |  |
| `orderunit` | text | 3 | Y |  |
| `returnerror` | hidden |  |  |  |
| `storekey` | hidden |  |  |  |
| `duedd` | text | 2 | Y |  |
| `duemm` | text | 2 | Y |  |
| `dueyy` | text | 2 | Y |  |
| `checkdate` | hidden |  |  |  |
| `datetype` | hidden |  |  |  |
| `suppledger` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `deladdress` | textarea |  | Y |  |
| `delseq` | text | 4 |  |  |
| `storecompno` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `convcode` | hidden |  |  |  |
| `partno` | hidden |  |  |  |
| `multislots` | hidden |  |  |  |
| `qtytomake` | hidden |  |  |  |
| `schedulingused` | hidden |  |  |  |
| `calloffsused` | hidden |  |  |  |
| `proforma` | checkbox |  |  |  |
| `accountstatus` | hidden |  |  |  |
| `stockinuse` | hidden |  |  |  |
| `ordertype` | hidden |  |  |  |
| `storematl` | hidden |  |  |  |
| `currencyinuse` | hidden |  |  |  |
| `importflag` | hidden |  |  |  |
| `salesexchrate` | hidden |  |  |  |
| `salesexchratelit` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `specdesc` | textarea |  | Y |  |
| `specmaterial` | text | 40 |  |  |
| `headerbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `extrabuttonlit` | hidden |  |  |  |
| `newdeladdlit` | hidden |  |  |  |
| `origorderprice` | hidden |  |  |  |
| `invoiceall` | hidden |  |  |  |
| `fromcrm` | hidden |  |  |  |
| `plandd` | text | 2 |  |  |
| `planmm` | text | 2 |  |  |
| `planyy` | text | 2 |  |  |
| `comporders` | checkbox |  |  |  |
| `planninginuse` | hidden |  |  |  |
| `nonmanufplanninginuse` | hidden |  |  |  |
| `proformauplift` | text | 2 |  |  |
| `proformainuse` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `showtable` | hidden |  |  |  |
| `requestno` | hidden |  |  |  |
| `delref` | text | 20 |  |  |
| `planequalorder` | hidden |  |  |  |
| `purchorder` | text | 8 |  |  |
| `WOnarrative` | hidden |  |  |  |
| `exactqty` | checkbox |  |  |  |
| `showexactqty` | hidden |  |  |  |
| `linkedordersinuse` | hidden |  |  |  |
| `linkedboard` | hidden |  |  |  |
| `compaddlit` | hidden |  |  |  |
| `deladdlit` | hidden |  |  |  |
| `compadd2lit` | hidden |  |  |  |
| `blankaddlit` | hidden |  |  |  |
| `outworkaddlit` | hidden |  |  |  |
| `ordercompany` | hidden |  |  |  |
| `purchitem` | hidden |  |  |  |
| `vonflats` | checkbox |  |  |  |
| `showvonflats` | hidden |  |  |  |
| `batchorder` | hidden |  |  |  |
| `usadate` | hidden |  |  |  |
| `borderno` | hidden |  |  |  |
| `showcomporders` | hidden |  |  |  |
| `fscmessage` | text | 30 | Y |  |
| `mcopndates` | hidden |  |  |  |
| `disposablepallets` | checkbox |  |  |  |
| `xdredi` | hidden |  |  |  |
| `usespecscores` | hidden |  |  |  |
| `warningmsg` | hidden |  |  |  |
| `whselit1` | hidden |  |  |  |
| `whselit2` | hidden |  |  |  |
| `whselit3` | hidden |  |  |  |
| `whselit4` | hidden |  |  |  |
| `whselit5` | hidden |  |  |  |
| `whselit6` | hidden |  |  |  |
| `materialgrade` | hidden |  |  |  |
| `productwarningmsg` | hidden |  |  |  |
| `impdecimal` | hidden |  |  |  |

Repeated (table) columns: `compno` (text x2), `compnosheets` (text x2), `sub` (hidden x2), `compmatl` (hidden x2), `compdim1` (text x2), `compdim1frac` (select x2), `compdim2` (text x2), `compdim2frac` (select x2), `compsqm` (text x2)

Buttons: `headerbutton`, `updatebutton`, `newdeladd`, `extrabutton`

## Page `PCKt001f`

- Title: orderlineBOX - PCKt001f
- Actions in the page script: `Refresh`, `Update`, `ValidateClass`
- Confirm prompts: -
- Programs it links to: `PCKt001`, `PCKt001dq`, `PCKt001f`, `PCKt001h`, `SERdbclass`
- Screen labels (in page order): Material Grade | Closure | Supplier | Flap | Height | Width | Length | WARNING! OUTSTANDING ORDERS EXIST | Deliver To | Spec Ref | Account | Style | Customer Reference | Customer Name | Maintain Specifications - Save Specification | Stock | Save Specification As | Alternate Reference | Transfer Stock | Material | Description | Product Class | Raise Version Reason

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `specref` | text | 6 | Y |  |
| `specversion` | text | 3 | Y |  |
| `styleno` | text | 6 | Y |  |
| `flute` | text | 1 | Y |  |
| `speccustref` | text | 20 | Y |  |
| `material` | text | 20 | Y |  |
| `suppcode` | text | 10 | Y |  |
| `speclength` | text | 4 | Y |  |
| `specwidth` | text | 4 | Y |  |
| `specdepth` | text | 4 | Y |  |
| `specflaps` | text | 4 | Y |  |
| `wspecref` | hidden |  |  |  |
| `wspecversion` | hidden |  |  |  |
| `newspecref` | text | 6 |  |  |
| `newspecversion` | text | 3 |  |  |
| `manorauto` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `returnerror` | hidden |  |  |  |
| `altspecref` | text | 30 |  |  |
| `altspecrefinuse` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `stockinuse` | hidden |  |  |  |
| `stockqty` | text | 9 | Y |  |
| `prevstockqty` | text | 9 | Y |  |
| `viewstock` | hidden |  |  |  |
| `transferstock` | checkbox |  |  |  |
| `selordercompany` | select |  |  |  |
| `multicompany` | hidden |  |  |  |
| `multifactories` | hidden |  |  |  |
| `selversion` | select |  |  | 001 - Retain Current Version; 002 - Raise To Next Version |
| `newspeccustref` | text | 80 |  |  |
| `calledprog` | hidden |  |  |  |
| `deladdname` | text | 35 | Y |  |
| `allowdelspec` | hidden |  |  |  |
| `suppledger` | text | 2 |  |  |
| `custledger` | text | 2 | Y |  |
| `headerbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `quoterequest` | hidden |  |  |  |
| `stitchglue` | select |  |  | None; Stitch; Glue; Both; Either; Taped; Hot Glue |
| `internalexternal` | select |  |  | None; Internal; External; Both |
| `stitchglueopt1` | hidden |  |  |  |
| `stitchglueopt2` | hidden |  |  |  |
| `stitchglueopt3` | hidden |  |  |  |
| `stitchglueopt4` | hidden |  |  |  |
| `stitchglueopt5` | hidden |  |  |  |
| `stitchglueopt6` | hidden |  |  |  |
| `intextopt1` | hidden |  |  |  |
| `intextopt2` | hidden |  |  |  |
| `intextopt3` | hidden |  |  |  |
| `intextopt4` | hidden |  |  |  |
| `specdesc` | textarea |  | Y |  |
| `specmaterial` | text | 40 |  |  |
| `classcode` | text | 2 |  |  |
| `classdesc` | text | 30 |  |  |
| `enterclass` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `autoemail` | hidden |  |  |  |
| `email` | checkbox |  |  |  |
| `reason` | text | 40 |  |  |
| `warningmsg` | hidden |  |  |  |
| `impdecimal` | hidden |  |  |  |

Buttons: `headerbutton`, `updatebutton`

## Page `PCKt001o`

- Title: orderlineBOX - PCKt001c
- Actions in the page script: -
- Confirm prompts: -
- Programs it links to: `PCKt001`, `PCKt001ca`, `PCKt001h`, `PCKt001o`, `PCKt001oa`
- Screen labels (in page order): Closure | Supplier | Material Grade | Flap | Height | Width | Length | Spec Ref | Account | Style | Customer Reference | Customer Name | Deliver To | View Specifications - Origination | Origination | Type | Reference | Status | Last PO | Cost Price | Sales Invoice | Charge Value | Material | Description

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `specref` | text | 6 | Y |  |
| `specversion` | text | 3 | Y |  |
| `styleno` | text | 6 | Y |  |
| `flute` | text | 1 | Y |  |
| `speccustref` | text | 20 | Y |  |
| `material` | text | 20 | Y |  |
| `suppcode` | text | 10 | Y |  |
| `speclength` | text | 4 | Y |  |
| `specwidth` | text | 4 | Y |  |
| `specdepth` | text | 4 | Y |  |
| `specflaps` | text | 4 | Y |  |
| `internalexternal` | select |  |  | Internal; External; Both; None |
| `stitchglue` | select |  |  | Stitch; Glue; Both; None; Either; Taped; Hot Glue |
| `custname` | text | 35 | Y |  |
| `wspecversion` | hidden |  |  |  |
| `wspecref` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `deladdname` | text | 35 | Y |  |
| `allowdelspec` | hidden |  |  |  |
| `suppledger` | text | 2 |  |  |
| `custledger` | text | 2 | Y |  |
| `headerbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `addbuttonlit` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `storekey` | hidden |  |  |  |
| `specdesc` | textarea |  | Y |  |
| `specmaterial` | text | 40 |  |  |
| `enqmode` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `impdecimal` | hidden |  |  |  |

Buttons: `headerbutton`, `addbutton`

## Page `PCKt001x`

- Title: orderlineBOX - PCKt001c
- Actions in the page script: -
- Confirm prompts: -
- Programs it links to: `PCKt001`, `PCKt001h`, `PCKt001x`, `PCKt001xa`
- Screen labels (in page order): Closure | Supplier | Material Grade | Flap | Height | Width | Length | Sample No | Spec Vers | Requested By | Date | Status | Approved/Rejected By | Spec Ref | Account | Style | Customer Reference | Customer Name | Deliver To | Maintain Specifications - Samples | Samples | Material | Description

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `specref` | text | 6 | Y |  |
| `specversion` | text | 3 | Y |  |
| `styleno` | text | 6 | Y |  |
| `flute` | text | 1 | Y |  |
| `speccustref` | text | 20 | Y |  |
| `material` | text | 20 | Y |  |
| `suppcode` | text | 10 | Y |  |
| `speclength` | text | 4 | Y |  |
| `specwidth` | text | 4 | Y |  |
| `specdepth` | text | 4 | Y |  |
| `specflaps` | text | 4 | Y |  |
| `internalexternal` | select |  |  | Internal; External; Both; None |
| `stitchglue` | select |  |  | Stitch; Glue; Both; None; Either; Taped; Hot Glue |
| `custname` | text | 35 | Y |  |
| `wspecversion` | hidden |  |  |  |
| `wspecref` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `allowdelspec` | hidden |  |  |  |
| `suppledger` | text | 2 |  |  |
| `custledger` | text | 2 | Y |  |
| `headerbuttonlit` | hidden |  |  |  |
| `addbuttonlit` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `storekey` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `specdesc` | textarea |  | Y |  |
| `specmaterial` | text | 40 |  |  |
| `enqmode` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `impdecimal` | hidden |  |  |  |

Buttons: `headerbutton`, `addbutton`

