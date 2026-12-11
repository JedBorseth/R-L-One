# PCKt001dr

Spec process route costing (Pricing > Process): per operation setup, run hours and cost per quantity break.

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKt001dr`

- Title: orderlineBOX - PCKt001dr
- Actions in the page script: `Delete`, `Print`, `Recost`, `Update`, `ValidateFactory`
- Confirm prompts: Delete All - Are You Sure? | Refresh Costs - Are You Sure?
- Programs it links to: `PCKSERdescfile`, `PCKt001d`, `PCKt001dra`, `PCKt001drb`, `PCKt001h`
- Screen labels (in page order): Closure | Supplier | Material Grade | Flap | Height | Width | Length | Sequence | Machine | Description | Opn Code | Cost for 500 | Cost for 1000 | Maintain Specifications - Process Costs | Deliver To | Spec Ref | Account | Style | Customer Reference | Customer Name | Factory | Material | Lock Process Route?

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
| `compdesc1` | text | 30 |  |  |
| `compdesc2` | text | 30 |  |  |
| `compwidth1` | text | 4 |  |  |
| `complength1` | text | 4 |  |  |
| `compwidth2` | text | 4 |  |  |
| `complength2` | text | 4 |  |  |
| `wspecref` | hidden |  |  |  |
| `wspecversion` | hidden |  |  |  |
| `tableclass1` | hidden |  |  |  |
| `tableclass2` | hidden |  |  |  |
| `tableclass3` | hidden |  |  |  |
| `tableclass4` | hidden |  |  |  |
| `tableclass5` | hidden |  |  |  |
| `tableclass6` | hidden |  |  |  |
| `tableclass7` | hidden |  |  |  |
| `tableclass8` | hidden |  |  |  |
| `tableclass9` | hidden |  |  |  |
| `tableclass10` | hidden |  |  |  |
| `storesub` | hidden |  |  |  |
| `updated` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `returnerror` | hidden |  |  |  |
| `selopnseq` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `multifactories` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `selfactory` | text | 3 |  |  |
| `selfactoryname` | text | 30 | Y |  |
| `allowdelspec` | hidden |  |  |  |
| `deladdname` | text | 35 | Y |  |
| `suppledger` | text | 2 |  |  |
| `custledger` | text | 2 | Y |  |
| `backbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `addbuttonlit` | hidden |  |  |  |
| `specdesc` | textarea |  | Y |  |
| `specmaterial` | text | 40 |  |  |
| `enqmode` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `refreshbuttonlit` | hidden |  |  |  |
| `lockroute` | checkbox |  |  |  |
| `lockrouteinuse` | hidden |  |  |  |
| `printbuttonlit` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `impdecimal` | hidden |  |  |  |

Repeated (table) columns: `opnseq` (text x5), `mc` (text x5), `sub` (hidden x5), `opnsetup` (hidden x5), `mcdesc` (text x5), `opncode` (text x5), `opncost1` (text x5), `opntime1` (hidden x5), `opncost2` (text x5), `opntime2` (hidden x5), `opncost3` (text x5), `opntime3` (hidden x5), `opncost4` (text x5), `opntime4` (hidden x5), `opncost5` (text x5), `opntime5` (hidden x5), `opncost6` (text x5), `opntime6` (hidden x5), `opncost7` (text x5), `opntime7` (hidden x5), `opncost8` (text x5), `opntime8` (hidden x5), `opncost9` (text x5), `opntime9` (hidden x5), `opncost10` (text x5), `opntime10` (hidden x5)

Buttons: `deletebutton`, `addbutton`, `backbutton`, `updatebutton`, `refreshbutton`, `printbutton`

