# WIPm002

Machines (speeds, setup, labour rate, size limits, min order penalty), variable rates (r), waste rates (w), alternate machines (a).

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `WIPm002_JMP`

- Title: Maintain Machines - WIPm002
- Actions in the page script: `Delete`, `Update`, `ValidateCC`, `ValidateMC`, `ValidateOpn`, `ValidatePlanMC`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `SERdescfile`, `WIPm002a`, `WIPm002r`, `WIPm002w`
- Screen labels (in page order): Maintain Machines | Machine | Description | Setup Time | Hours Per Day | Production Rate | Hrs:Mins | Units/Hour | Standard Tool Cost | Minimum Order Quantity | Minimum Order Penalty | Board Width | Minimum | Maximum | Board Length | Panel Size | Cost Centre | Operation Code | Die Cutter? | Update Route and Works Orders? | Standard Machine Rates | Labour | Variable Overheads | Fixed Overheads | Non Die Cut Trim - W | Maximum No Of Tools? | Slotter? | Slitter? | Maximum No Of Knives? | Assembler? | Slit Scorer? | Maximum No Of Reverse Tools? | No Of Operators | Computerised Chop | Planning Master Machine | Start Of Day | Non Die Cut Trim - L | Planning Primary Machine | Planning Secondary Machine | Flute Feed Either Direction? | Printer | Stitcher? | Gluer? | Minimum SQM | Board Waste % | Sequence | Case Maker? | PO Ref Code | Recost Spec Process Cost? | Use Units Per Hour? | Extra Operators | Extra Operators Length | Extra Operators Width | Total Daily Capacity | Capacity Type | Machine Group

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `machine` | text | 3 |  |  |
| `desc` | text | 30 |  |  |
| `setuphrs` | text | 2 |  |  |
| `hrsperday` | text | 2 |  |  |
| `prodrate` | text | 10 |  |  |
| `stdtoolcost` | text | 8 |  |  |
| `minordqty` | text | 8 |  |  |
| `minordpent` | text | 8 |  |  |
| `minboardwidth` | text | 4 |  |  |
| `updatefiles` | checkbox |  |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `minsperday` | text | 2 |  |  |
| `setupmins` | text | 2 |  |  |
| `labourrate` | text | 10 |  |  |
| `variablerate` | text | 10 |  |  |
| `fixedrate` | text | 10 |  |  |
| `costcentre` | text | 3 |  |  |
| `ccdesc` | text | 30 | Y |  |
| `maxboardwidth` | text | 4 |  |  |
| `matwidthtol` | hidden |  |  |  |
| `opcode` | text | 3 |  |  |
| `opndesc` | text | 30 | Y |  |
| `focusfield` | hidden |  |  |  |
| `diecut` | checkbox |  |  |  |
| `minboardlength` | text | 4 |  |  |
| `maxboardlength` | text | 4 |  |  |
| `minpanel` | text | 4 |  |  |
| `maxpanel` | text | 4 |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `altbuttonlit` | hidden |  |  |  |
| `deckletrim` | text | 2 |  |  |
| `choptrim` | text | 2 |  |  |
| `maxtools` | text | 2 |  |  |
| `slotter` | checkbox |  |  |  |
| `slitter` | checkbox |  |  |  |
| `maxknives` | text | 2 |  |  |
| `divsinuse` | hidden |  |  |  |
| `assembler` | checkbox |  |  |  |
| `slitscorer` | checkbox |  |  |  |
| `maxrevtools` | text | 2 |  |  |
| `operators` | text | 2 |  |  |
| `ratebuttonlit` | hidden |  |  |  |
| `minchop` | text | 4 |  |  |
| `maxchop` | text | 4 |  |  |
| `planmachine` | text | 3 |  |  |
| `planninginuse` | hidden |  |  |  |
| `startdayhrs` | text | 2 |  |  |
| `startdaymins` | text | 2 |  |  |
| `imperial` | hidden |  |  |  |
| `minboardwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `maxboardwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `minboardlengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `minpanelfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `minchopfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `maxboardlengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `maxpanelfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `maxchopfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `deckletrimfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `choptrimfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `varmcrates` | hidden |  |  |  |
| `planprimarymc` | checkbox |  |  |  |
| `plansecondarymc` | select |  |  | N/A; Highlight Red; Highlight Yellow; Highlight Green; Highlight Blue; Highlight Orange; Highlight Pink; Highlight Purple |
| `flutefeed` | checkbox |  |  |  |
| `mcprinter` | checkbox |  |  |  |
| `mcwaste` | hidden |  |  |  |
| `wastebuttonlit` | hidden |  |  |  |
| `stitcher` | checkbox |  |  |  |
| `gluer` | checkbox |  |  |  |
| `minsqm` | text | 8 |  |  |
| `boardwaste` | text | 3 |  |  |
| `planseq` | text | 2 |  |  |
| `casemaker` | checkbox |  |  |  |
| `porefcode` | text | 1 |  |  |
| `recostspecs` | checkbox |  |  |  |
| `useunitsperhour` | checkbox |  |  |  |
| `extraoperators` | text | 2 |  |  |
| `extraoperatorslength` | text | 4 |  |  |
| `extraoperatorswidth` | text | 4 |  |  |
| `maxordqty` | text | 8 |  |  |
| `totcapacity` | text | 8 |  |  |
| `capacitytype` | select |  |  | Linear Metres - Chop; LInear Metres - Deckle; No Passes |
| `usemcutilization` | hidden |  |  |  |
| `linearmetres` | hidden |  |  |  |
| `mcgroup` | select |  |  | N/A; Production; Die Cutter; Finishing |

Buttons: `deletebutton`, `updatebutton`, `altmcbutton`, `ratebutton`, `wastebutton`

## Page `WIPm002r_JMP`

- Title: Maintain Alternate Machines - WIPm002a
- Actions in the page script: `ChangeType`, `Delete`, `Update`, `ValidateFlute`, `ValidateStyleno`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKSERuqflutes`, `PCKSERuqstyl`, `WIPm002r`
- Screen labels (in page order): Maintain Machines - Production Rate Table | Machine | Rate Based On | Length | Width | Units Per Hour | Flute | Style

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `mc` | text | 3 | Y |  |
| `desc` | text | 30 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `machine` | hidden |  |  |  |
| `searchfield` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `ratetype` | select |  |  | Board Size; Piece Size; Quantity; Fixed Ohead |
| `deletebuttonlit` | hidden |  |  |  |
| `flute` | text | 1 |  |  |
| `flutedesc` | text | 30 | Y |  |
| `styleno` | text | 4 |  |  |
| `usestyle` | hidden |  |  |  |
| `stylenodesc` | text | 30 | Y |  |
| `calledprog` | hidden |  |  |  |

Repeated (table) columns: `tablelen` (text x15), `tablewid` (text x15), `tablerate` (text x15), `table2len` (text x15), `table2wid` (text x15), `table2rate` (text x15), `table3len` (text x15), `table3wid` (text x15), `table3rate` (text x15)

Buttons: `backbutton`, `updatebutton`, `deletebutton`

## Page `WIPm002w_JMP`

- Title: Maintain Alternate Machines - WIPm002a
- Actions in the page script: `ChangeType`, `Delete`, `Update`, `ValidateFlute`, `ValidateStyleno`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKSERuqflutes`, `PCKSERuqstyl`, `WIPm002w`
- Screen labels (in page order): Maintain Machines - Board Cost Waste Uplift | Machine | Based On | Length | Width | Percent | Flute | Production Extra % | Style

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `mc` | text | 3 | Y |  |
| `desc` | text | 30 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `machine` | hidden |  |  |  |
| `searchfield` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `ratetype` | select |  |  | Board Size; Piece Size; Quantity; Value |
| `deletebuttonlit` | hidden |  |  |  |
| `flute` | text | 1 |  |  |
| `flutedesc` | text | 30 | Y |  |
| `extrapcent` | text | 3 |  |  |
| `styleno` | text | 4 |  |  |
| `stylenodesc` | text | 30 | Y |  |
| `usestyle` | hidden |  |  |  |

Repeated (table) columns: `tablelen` (text x15), `tablewid` (text x15), `tablerate` (text x15), `table2len` (text x15), `table2wid` (text x15), `table2rate` (text x15), `table3len` (text x15), `table3wid` (text x15), `table3rate` (text x15)

Buttons: `backbutton`, `updatebutton`, `deletebutton`

## Page `WIPm002a_JMP`

- Title: Maintain Alternate Machines - WIPm002a
- Actions in the page script: `Delete`, `Update`, `ValidateMC`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `SERdescfile`, `WIPm002a`
- Screen labels (in page order): Maintain Machines - Alternate Machines | Machine | Minimum | Maximum | Board Width | Alternate | Min/Max Board Width

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `mc` | text | 3 | Y |  |
| `desc` | text | 30 | Y |  |
| `minboardwidth` | text | 8 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `maxboardwidth` | text | 8 | Y |  |
| `focusfield` | hidden |  |  |  |
| `altmc1` | text | 3 |  |  |
| `altmc2` | text | 3 |  |  |
| `altmc3` | text | 3 |  |  |
| `altmc4` | text | 3 |  |  |
| `altmc5` | text | 3 |  |  |
| `altdesc1` | text | 30 | Y |  |
| `altdesc2` | text | 30 | Y |  |
| `altdesc3` | text | 30 | Y |  |
| `altdesc4` | text | 30 | Y |  |
| `altdesc5` | text | 30 | Y |  |
| `altminboardwidth1` | text | 8 | Y |  |
| `altmaxboardwidth1` | text | 8 | Y |  |
| `altminboardwidth2` | text | 8 | Y |  |
| `altmaxboardwidth2` | text | 8 | Y |  |
| `altminboardwidth3` | text | 8 | Y |  |
| `altmaxboardwidth3` | text | 8 | Y |  |
| `altminboardwidth4` | text | 8 | Y |  |
| `altmaxboardwidth4` | text | 8 | Y |  |
| `altminboardwidth5` | text | 8 | Y |  |
| `altmaxboardwidth5` | text | 8 | Y |  |
| `machine` | hidden |  |  |  |
| `searchfield` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |

Buttons: `backbutton`, `deletebutton`, `updatebutton`

