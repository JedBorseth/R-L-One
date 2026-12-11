# PCKm003

Styles maintenance: style header, components (a), component formulae (b), formula element logic (c), standard process route (d, da) and style prices (PCKm039).

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKm003_201B`

- Title: orderlineBOX - PCKm003
- Actions in the page script: `Clone`, `Delete`, `Update`, `ValidateFlute`, `ValidateStyleno`
- Confirm prompts: Create New Style From Current Style? | Delete - Are You Sure? | Updating Could Affect Existing Specs - Are You Sure?
- Programs it links to: `PCKSERuqstyl`, `PCKm003a`, `PCKm003d`, `PCKm039`
- Screen labels (in page order): Maintain Styles | Style | Flute | Description | Non Corrugated? | Flap Required? | Percentage Of Flat | Print Scores? | Manual Dimensions? | Multi Depth? | Divisions? | New Style/Flute | Component | Quantity | Buffers? | Pads? | Scores? | Reverse Scores? | Minimum Job Value | Portal Selectable? | Pallet Stack Factor % | Live Style? | 2 Dimensional?

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `styleno` | text | 4 |  |  |
| `screenmsg` | text | 11 |  |  |
| `stylenodesc` | text | 30 |  |  |
| `flute` | text | 1 |  |  |
| `updatetype` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `compqty1` | text | 2 |  |  |
| `searchflag` | hidden |  |  |  |
| `flapreqd` | checkbox |  |  |  |
| `flatpcent` | text | 6 |  |  |
| `compqty2` | text | 2 |  |  |
| `compqty3` | text | 2 |  |  |
| `compqty4` | text | 2 |  |  |
| `compdesc1` | text | 30 |  |  |
| `compdesc2` | text | 30 |  |  |
| `compdesc3` | text | 30 |  |  |
| `compdesc4` | text | 30 |  |  |
| `compqty5` | text | 2 |  |  |
| `compdesc5` | text | 30 |  |  |
| `printscores` | checkbox |  |  |  |
| `noncorrugated` | checkbox |  |  |  |
| `multidepth` | checkbox |  |  |  |
| `newstyleno` | text | 4 |  |  |
| `newflute` | text | 1 |  |  |
| `cloneflag` | hidden |  |  |  |
| `divisions` | checkbox |  |  |  |
| `allowdivisions` | hidden |  |  |  |
| `formulabuttonlit` | hidden |  |  |  |
| `processbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `clonebuttonlit` | hidden |  |  |  |
| `buffers` | checkbox |  |  |  |
| `pads` | checkbox |  |  |  |
| `slits` | checkbox |  |  |  |
| `revslits` | checkbox |  |  |  |
| `minjobamount` | text | 8 |  |  |
| `minjobamountflag` | hidden |  |  |  |
| `manualdims` | select |  |  | Calculated Dimensions/Scores; Manual Dimensions; Calculated Dimensions/Manual Scores |
| `portalselectable` | checkbox |  |  |  |
| `portalinuse` | hidden |  |  |  |
| `stackfactor` | text | 3 |  |  |
| `calculatepalletqty` | hidden |  |  |  |
| `livestyle` | checkbox |  |  |  |
| `hidestyles` | hidden |  |  |  |
| `bipquotations` | hidden |  |  |  |
| `pricesbuttonlit` | hidden |  |  |  |
| `twodims` | checkbox |  |  |  |

Buttons: `updatebutton`, `deletebutton`, `formulaebutton`, `processbutton`, `clonebutton`, `pricesbutton`

## Page `PCKm003a_201B`

- Title: orderlineBOX - PCKm003a
- Actions in the page script: -
- Confirm prompts: -
- Programs it links to: `PCKm003a`, `PCKm003b`
- Screen labels (in page order): Component | Description | Quantity | 0201 Box | Maintain Styles - Components | Style | Flute

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `styleno` | text | 4 |  |  |
| `screenmsg` | text | 11 |  |  |
| `stylenodesc` | text | 30 |  |  |
| `flute` | text | 1 |  |  |
| `updatetype` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `selcompno` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |

Repeated (table) columns: `sub` (hidden x5), `tablecompno` (hidden x5)

Buttons: `backbutton`

## Page `PCKm003b_201B_1`

- Title: orderlineBOX - PCKm003b
- Actions in the page script: `Delete`
- Confirm prompts: Delete Formula - Are You Sure?
- Programs it links to: `PCKm003a`, `PCKm003b`, `PCKm003c`
- Screen labels (in page order): Element | Flute | Description | Style | Component | Maintain Styles - Component Formulae

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `styleno` | text | 4 |  |  |
| `screenmsg` | text | 11 |  |  |
| `stylenodesc` | text | 30 |  |  |
| `flute` | text | 1 |  |  |
| `updatetype` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `compdesc` | text | 30 |  |  |
| `compno` | hidden |  |  |  |
| `selseqno` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |

Repeated (table) columns: `sub` (hidden x11), `tableseqno` (hidden x11), `element1` (text x11), `plus1` (text x11), `plus2` (text x11), `plus3` (text x11), `plus4` (text x11), `plus5` (text x11), `plus6` (text x11), `plus7` (text x11), `plus8` (text x11), `plus9` (text x11)

Buttons: `backbutton`, `deletebutton`

## Page `PCKm003c_201B_1_2`

- Title: orderlineBOX - PCKm003c
- Actions in the page script: `Delete`, `Update`
- Confirm prompts: -
- Programs it links to: `PCKm003b`, `PCKm003c`
- Screen labels (in page order): Seq No | + | Maintain Styles - Component Formulae Logic | Component | Flute | Description | Style | Element | Factor | Object | Allowance

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `styleno` | text | 4 |  |  |
| `screenmsg` | text | 11 |  |  |
| `stylenodesc` | text | 30 |  |  |
| `flute` | text | 1 |  |  |
| `updatetype` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `compdesc` | text | 30 |  |  |
| `compno` | hidden |  |  |  |
| `seqno` | text | 2 |  |  |
| `factor1` | text | 4 |  |  |
| `factor2` | text | 4 |  |  |
| `factor3` | text | 4 |  |  |
| `factor4` | text | 4 |  |  |
| `factor5` | text | 4 |  |  |
| `factor6` | text | 4 |  |  |
| `factor7` | text | 4 |  |  |
| `factor8` | text | 4 |  |  |
| `factor9` | text | 4 |  |  |
| `factor10` | text | 4 |  |  |
| `object1` | select |  |  | L; B; H; F; N; T |
| `object3` | select |  |  | L; B; H; F; N; T |
| `object4` | select |  |  | L; B; H; F; N; T |
| `object5` | select |  |  | L; B; H; F; N; T |
| `object6` | select |  |  | L; B; H; F; N; T |
| `object7` | select |  |  | L; B; H; F; N; T |
| `object8` | select |  |  | L; B; H; F; N; T |
| `object9` | select |  |  | L; B; H; F; N; T |
| `object10` | select |  |  | L; B; H; F; N; T |
| `objectno1` | text | 2 |  |  |
| `objectno2` | text | 2 |  |  |
| `objectno3` | text | 2 |  |  |
| `objectno4` | text | 2 |  |  |
| `objectno5` | text | 2 |  |  |
| `objectno6` | text | 2 |  |  |
| `objectno7` | text | 2 |  |  |
| `objectno8` | text | 2 |  |  |
| `objectno9` | text | 2 |  |  |
| `objectno10` | text | 2 |  |  |
| `allow1` | text | 4 |  |  |
| `allow2` | text | 4 |  |  |
| `allow3` | text | 4 |  |  |
| `allow4` | text | 4 |  |  |
| `allow5` | text | 4 |  |  |
| `allow6` | text | 4 |  |  |
| `allow7` | text | 4 |  |  |
| `allow8` | text | 4 |  |  |
| `allow9` | text | 4 |  |  |
| `allow10` | text | 4 |  |  |
| `returnerror` | hidden |  |  |  |
| `object2` | select |  |  | L; B; H; F; N; T |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `allowfrac1` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `imperial` | hidden |  |  |  |
| `allowfrac2` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `allowfrac3` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `allowfrac4` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `allowfrac5` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `allowfrac6` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `allowfrac7` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `allowfrac8` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `allowfrac9` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `allowfrac10` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `impdecimal` | hidden |  |  |  |

Buttons: `backbutton`, `deletebutton`, `updatebutton`

## Page `PCKm003d_201B`

- Title: orderlineBOX - PCKm003d
- Actions in the page script: `Clone`
- Confirm prompts: Copy Process Route?
- Programs it links to: `PCKm003d`, `PCKm003da`, `WIPm002r`
- Screen labels (in page order): Sequence | Machine | Description | Cost Centre | Opn Code | Std Units/Hour | Operators | Setup | Outside Process | Code | Reporting Station | _ | Maintain Styles - Process Route | Flute | Style | From Style/Flute

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `searchfield` | hidden |  |  |  |
| `styleno` | text | 4 |  |  |
| `stylenodesc` | text | 30 |  |  |
| `flute` | text | 1 |  |  |
| `errormesg` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `backflushsub` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `selopnseq` | hidden |  |  |  |
| `newbuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `newstyleno` | text | 4 |  |  |
| `newflute` | text | 1 |  |  |
| `clonebuttonlit` | hidden |  |  |  |
| `cloneflag` | hidden |  |  |  |
| `selmc` | hidden |  |  |  |
| `stylerates` | hidden |  |  |  |
| `storevartype` | hidden |  |  |  |

Repeated (table) columns: `opnseq` (text x4), `mc` (text x4), `sub` (hidden x4), `vartype` (hidden x4), `opndesc` (text x4), `cc` (text x4), `opncode` (text x4), `hoursmins` (text x4), `nooperators` (text x4), `setup` (text x4), `outsidecode` (text x4)

Buttons: `backbutton`, `newbutton`, `clonebutton`

## Page `PCKm003da_201B_20`

- Title: orderlineBOX - PCKm003da
- Actions in the page script: `Delete`, `Refresh`, `SearchCC`, `SearchMC`, `SearchOC`, `SearchOW`, `Update`, `ValidateCC`, `ValidateMC`, `ValidateOpn`, `ValidateOutwork`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKm003da`, `SERdescfile`, `SERoutwork`
- Screen labels (in page order): Sequence | Machine | Operation Code | Cost Centre | Units/Hour | Run Speed | Setup Time | Hrs:Mins | Operators | Outside Process | Code | Join Type | Maintain Styles - Process Route | Print Type | Hand Holes? | Component | Stockboard Routing? | Diecut Routing? | Case Maker Routing?

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `updatetype` | hidden |  |  |  |
| `flute` | hidden |  |  |  |
| `opnseq` | text | 3 |  |  |
| `opcode` | text | 3 |  |  |
| `opndesc` | text | 30 | Y |  |
| `costcentre` | text | 3 |  |  |
| `ccdesc` | text | 30 | Y |  |
| `machine` | text | 3 |  |  |
| `mcdesc` | text | 30 | Y |  |
| `nooperators` | text | 4 |  |  |
| `setuphrs` | text | 4 |  |  |
| `errormesg` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `whichfield` | hidden |  |  |  |
| `styleno` | hidden |  |  |  |
| `runspeed` | text | 11 |  |  |
| `unitsormins` | hidden |  |  |  |
| `outsidepro` | checkbox |  |  |  |
| `speccode` | text | 3 |  |  |
| `setupmins` | text | 2 |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `routetype` | select |  |  | Any; Glued Job; Stitched Job; Joined Job; Unjoined Job |
| `outdesc` | text | 50 | Y |  |
| `printtype` | select |  |  | Any; Plain; 1 Colour; 2 Colour; 3 Colour; 4 Colour; 5 Colour |
| `handholes` | checkbox |  |  |  |
| `component` | text | 1 |  |  |
| `stockboardprocess` | select |  |  | Yes; No; Any |
| `diecut` | select |  |  | Yes; No; Any |
| `casemaker` | select |  |  | Yes; No; Any |

Buttons: `deletebutton`, `updatebutton`, `backbutton`

## Page `PCKm039_201B`

- Title: orderlineBOX - PCKm011
- Actions in the page script: `Next`, `Prev`, `Update`, `ValidateStyleno`, `ValidateSuppCode`
- Confirm prompts: Update Prices - Are You Sure?
- Programs it links to: `PCKSERsupplier`, `PCKSERuqstyl`, `PCKm039`, `PCKm039c`
- Screen labels (in page order): Material | Description | 0 __to__ 999 | 1000 __to__ 4999 | 5000 __to__ 9999 | 10000 __to__ 19999 | 20000 __to__ 24999 | 25000 __to__ 49999 | 50000 __to__ 74999 | 75000 __to__ 99999 | Maintain Supplier Prices/1000m² | Supplier | Style/Flute

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `showtable` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `suppname` | text | 35 | Y |  |
| `suppcode` | text | 10 |  |  |
| `searchflag` | hidden |  |  |  |
| `suppledger` | hidden |  |  |  |
| `maxsub` | hidden |  |  |  |
| `delcol` | hidden |  |  |  |
| `firstkey` | hidden |  |  |  |
| `lastkey` | hidden |  |  |  |
| `prevrecs` | hidden |  |  |  |
| `morerecs` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `styleno` | text | 4 |  |  |
| `flute` | text | 1 |  |  |
| `styledescription` | text | 35 | Y |  |
| `whichfield` | hidden |  |  |  |
| `calledprog` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |

Buttons: `updatebutton`, `backbutton`, `colsbutton`

