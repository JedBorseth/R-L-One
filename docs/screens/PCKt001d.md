# PCKt001d

Spec Pricing (cost build-up per quantity break, markup, approved sell price) and the per-break board detail / alternate-quantity screen PCKt001daa.

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKt001d`

- Title: orderlineBOX - PCKt001d
- Actions in the page script: `Additional`, `Allowance`, `AltQty`, `Approved`, `Board`, `BoughtIn`, `ChangeDisplay`, `Margin`, `MarginTHO`, `Print`, `Process`, `Recost`, `ResetScores`, `SQM`, `SetPrice`, `UnSetPrice`, `UpdateComponents`, `UpdatePrices`, `UpdateScores`, `Waste`
- Confirm prompts: Fix Selling Price? | Unfix Selling Price? | Update Blank Sizes - Are You Sure? | Update Scores - Are You Sure?
- Programs it links to: `PCKSERuqmatp`, `PCKt001`, `PCKt001daa`, `PCKt001db`, `PCKt001dc`, `PCKt001dcp`, `PCKt001dd`, `PCKt001dfc`, `PCKt001dq`, `PCKt001dr`, `PCKt001ds`, `PCKt001dx`, `PCKt001dz`, `PCKt001f`, `PCKt001h`, `UTLm005x`
- Screen labels (in page order): Closure | Supplier | Material Grade | Flap | Height | Width | Length | No Up - W/L | Pallet Qty | Quantity | ft² | Board Cost / 1000ft² | Waste % | Board Cost / Each | Board Cost / THO | Component Cost / THO | Process Cost / THO | Additional Cost / THO | Total Cost / THO | Board Markup % | Markup % | Sell Price Approved / EAC | Total Value | Total Margin | Margin / EAC | Value Added | Value Added % | Alt. Qty | Alt Price / EAC | Alt. Value | Notes | Quoted | Board Cost/1000 SQM Changed Since Last Quoted | Rate | Maintain Specifications - Prices | Deliver To | Spec Ref | Account | Style | Customer Reference | Customer Name | Component Sizes | Scores | Classification | Material | Description

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `storesub` | hidden |  |  |  |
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
| `nodecal` | text | 2 | Y |  |
| `nochop` | text | 2 | Y |  |
| `palletqty` | text | 6 | Y |  |
| `wspecref` | hidden |  |  |  |
| `wspecversion` | hidden |  |  |  |
| `compdesc1` | text | 30 |  |  |
| `compdesc2` | text | 30 |  |  |
| `compdesc3` | text | 30 |  |  |
| `compwidth1` | text | 4 |  |  |
| `compwidth2` | text | 4 |  |  |
| `compwidth3` | text | 4 |  |  |
| `complength1` | text | 4 |  |  |
| `complength2` | text | 4 |  |  |
| `complength3` | text | 4 |  |  |
| `focussub` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `printid` | hidden |  |  |  |
| `comp1score1` | text | 4 |  |  |
| `comp1score2` | text | 4 |  |  |
| `comp1score3` | text | 4 |  |  |
| `comp1score4` | text | 4 |  |  |
| `comp1score5` | text | 4 |  |  |
| `comp2score1` | text | 4 |  |  |
| `comp2score2` | text | 4 |  |  |
| `comp2score3` | text | 4 |  |  |
| `comp2score4` | text | 4 |  |  |
| `comp2score5` | text | 4 |  |  |
| `comp3score1` | text | 4 |  |  |
| `comp3score2` | text | 4 |  |  |
| `comp3score3` | text | 4 |  |  |
| `comp3score4` | text | 4 |  |  |
| `comp3score5` | text | 4 |  |  |
| `comp1noscores` | hidden |  |  |  |
| `comp2noscores` | hidden |  |  |  |
| `comp3noscores` | hidden |  |  |  |
| `manualscores` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `manualdims` | hidden |  |  |  |
| `comp1score6` | text | 4 |  |  |
| `comp1score7` | text | 4 |  |  |
| `comp1score8` | text | 4 |  |  |
| `comp1score9` | text | 4 |  |  |
| `comp1score10` | text | 4 |  |  |
| `comp2score6` | text | 4 |  |  |
| `comp2score7` | text | 4 |  |  |
| `comp2score8` | text | 4 |  |  |
| `comp2score9` | text | 4 |  |  |
| `comp2score10` | text | 4 |  |  |
| `comp3score6` | text | 4 |  |  |
| `comp3score7` | text | 4 |  |  |
| `comp3score8` | text | 4 |  |  |
| `comp3score9` | text | 4 |  |  |
| `comp3score10` | text | 4 |  |  |
| `boardpricechanged` | hidden |  |  |  |
| `currencyinuse` | hidden |  |  |  |
| `displaycurr` | select |  |  | (EUR); (GBP) |
| `exchrate` | text | 11 | Y |  |
| `currcode` | hidden |  |  |  |
| `boughtin` | hidden |  |  |  |
| `multichargeprices` | hidden |  |  |  |
| `MsgText1` | hidden |  |  |  |
| `MsgText2` | hidden |  |  |  |
| `MsgText3` | hidden |  |  |  |
| `MsgText4` | hidden |  |  |  |
| `MsgText5` | hidden |  |  |  |
| `MsgText6` | hidden |  |  |  |
| `displaysheets` | hidden |  |  |  |
| `maxsub` | hidden |  |  |  |
| `storepart` | hidden |  |  |  |
| `compdesc4` | text | 30 |  |  |
| `compwidth4` | text | 4 |  |  |
| `complength4` | text | 4 |  |  |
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
| `comp4noscores` | hidden |  |  |  |
| `delprices` | hidden |  |  |  |
| `deladdname` | text | 35 | Y |  |
| `allowdelspec` | hidden |  |  |  |
| `additprices` | hidden |  |  |  |
| `processprices` | hidden |  |  |  |
| `bipprices` | hidden |  |  |  |
| `custprices` | hidden |  |  |  |
| `quoterequests` | hidden |  |  |  |
| `hideaddcost` | hidden |  |  |  |
| `requestbuttonlit` | hidden |  |  |  |
| `headerbuttonlit` | hidden |  |  |  |
| `boughtinbuttonlit` | hidden |  |  |  |
| `printbuttonlit` | hidden |  |  |  |
| `chargesbuttonlit` | hidden |  |  |  |
| `labourbuttonlit` | hidden |  |  |  |
| `delpricesbuttonlit` | hidden |  |  |  |
| `xrefbuttonlit` | hidden |  |  |  |
| `suppledger` | text | 2 |  |  |
| `custledger` | text | 2 | Y |  |
| `updatebuttonlit` | hidden |  |  |  |
| `manscoresbuttonlit` | hidden |  |  |  |
| `resetbuttonlit` | hidden |  |  |  |
| `componentsexist` | hidden |  |  |  |
| `classcode` | text | 2 |  |  |
| `classdesc` | text | 30 |  |  |
| `specdesc` | textarea |  | Y |  |
| `specmaterial` | text | 40 |  |  |
| `enqmode` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `compwidth1frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `complength1frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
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
| `compwidth2frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `compwidth3frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `compwidth4frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `complength2frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `complength3frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `complength4frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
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
| `comp4score1frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp4score2frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp4score3frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp4score4frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp4score5frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp4score6frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp4score7frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp4score8frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp4score9frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comp4score10frac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `comparebipmanuf` | hidden |  |  |  |
| `showvalueadded` | hidden |  |  |  |
| `boardspecialprice` | hidden |  |  |  |
| `minqty` | hidden |  |  |  |
| `m2Text2` | hidden |  |  |  |
| `m2Text1` | hidden |  |  |  |
| `m2Text3` | hidden |  |  |  |
| `m2Text4` | hidden |  |  |  |
| `m2Text5` | hidden |  |  |  |
| `m2Text6` | hidden |  |  |  |
| `displaym2` | hidden |  |  |  |
| `priceText1` | hidden |  |  |  |
| `priceText2` | hidden |  |  |  |
| `priceText3` | hidden |  |  |  |
| `priceText4` | hidden |  |  |  |
| `priceText5` | hidden |  |  |  |
| `priceText6` | hidden |  |  |  |
| `machinewaste` | hidden |  |  |  |
| `showboardmarkup` | hidden |  |  |  |
| `salesonly` | hidden |  |  |  |
| `commonblank` | hidden |  |  |  |
| `displayimpcurr` | select |  |  | (CAD); (USD) |
| `impdecimal` | hidden |  |  |  |

Repeated (table) columns: `tableqty` (text x2), `tablesqm` (text x2), `sub` (hidden x2), `tablesub` (hidden x2), `TableMsgText` (hidden x2), `matwarn` (hidden x2), `hidden8` (hidden x2), `tableboardcostpertho` (text x2), `tableboardwaste` (text x2), `tableboardcosteach` (text x2), `tableboardcosts` (text x2), `actboardcosts` (hidden x2), `tableboughtincosts` (text x2), `actboughtincosts` (hidden x2), `tablelabourcosts` (text x2), `actlabourcosts` (hidden x2), `tableadditcosts` (text x2), `actadditcosts` (hidden x2), `tabletotalcosts` (text x2), `tableboardmarkup` (text x2), `tableallow` (text x2), `tableapproved` (text x2), `tablemargin` (text x2), `tablemargintho` (text x2), `tablevalueadded` (text x2), `tablevalueaddedpc` (text x2), `tablevalueaddedboardpc` (text x2), `tablealtqty` (text x2), `tablenote` (text x2)

Buttons: `updatebutton`, `pricesbutton`, `chargesbutton`, `labourbutton`, `boughtinbutton`, `scoresbutton`, `resetbutton`, `manscoresbutton`, `recostbutton`, `requestbutton`, `xrefbutton`, `delpricesbutton`, `headerbutton`, `printbutton`

## Page `PCKt001daa_1`

- Title: orderlineBOX - PCKt001daa
- Actions in the page script: `Refresh`
- Confirm prompts: -
- Programs it links to: `PCKt001daa`, `PCKt001h`
- Screen labels (in page order): Account | Style | Spec. Ref. | Customer Ref. | Material Grade | Supplier | Length | Breadth | Height | Flaps | Closure | Spec'd Quantity | Price | Total Value | Alt. Quantity | Customer Name | Deliver To | Material | Description | Maintain Specifications - Alternate Quantity Prices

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
| `qtysub` | hidden |  |  |  |
| `specqty` | text | 7 | Y |  |
| `specprice` | text | 10 | Y |  |
| `speccost` | text | 10 | Y |  |
| `tablecomp` | text | 30 | Y |  |
| `tablewidth` | text | 5 | Y |  |
| `tablelength` | text | 5 | Y |  |
| `tableqty` | text | 2 | Y |  |
| `tablesqm` | text | 7 | Y |  |
| `sub` | hidden |  |  |  |
| `tablesub` | hidden |  |  |  |
| `tableprice` | text | 9 | Y |  |
| `tableboardcost` | text | 9 | Y |  |
| `tablealtsqm` | text | 7 | Y |  |
| `tablealtprice` | text | 9 | Y |  |
| `tablealtboardcost` | text | 9 | Y |  |
| `altqty` | text | 7 | Y |  |
| `altprice` | text | 10 | Y |  |
| `altcost` | text | 10 | Y |  |
| `smdetails` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `specunit` | text | 3 | Y |  |
| `altunit` | text | 3 | Y |  |
| `origcomponents` | hidden |  |  |  |
| `sqmsub` | hidden |  |  |  |
| `specsqm` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `deladdname` | text | 35 | Y |  |
| `allowdelspec` | hidden |  |  |  |
| `specdesc` | textarea |  | Y |  |
| `specmaterial` | text | 40 |  |  |
| `enqmode` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `impdecimal` | hidden |  |  |  |

Buttons: `headerbutton`, `resetbutton`

