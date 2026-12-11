# PCKt001

Maintain Specifications (the spec / estimate main screen), opened in enquiry mode on a test spec.

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKt001`

- Title: orderlineBOX - PCKt001 v1
- Actions in the page script: `CallCell`, `CallPad`, `Clone`, `Closure`, `Dimensions`, `HandHoles`, `Job`, `New`, `NoColours`, `Pallet`, `PrintSpec`, `Printed`, `Qty1`, `Quote`, `Refresh`, `Reset`, `Resume`, `Route`, `Suspend`, `Update`, `ValidateAltspecref`, `ValidateClass`, `ValidateCustCode`, `ValidateCustLed`, `ValidateCustomer`, `ValidateMaterialGrade`, `ValidatePartno`, `ValidateSpecref`, `ValidateStockBoardGrade`, `ValidateStyleno`, `ValidateUnit`
- Confirm prompts: Any Unsaved Data Will Be Lost - Are You Sure? | Create New Spec From Current Spec? | Fix Pallet Qty? | Refresh Process Route? | Resume Previously Suspended Spec? | Suspend Current Spec To Resume Later? | Un-fix Pallet Qty? | WARNING BELOW MINIMUM BOARD QTY - CHOOSE STOCK BOARD
- Programs it links to: `PCKSERcustomer`, `PCKSERsimuqspecs`, `PCKSERuqcaps`, `PCKSERuqmatp`, `PCKSERuqspec`, `PCKSERuqstyl`, `PCKm006`, `PCKm015a`, `PCKp004`, `PCKserstkboard`, `PCKt001a`, `PCKt001b`, `PCKt001c`, `PCKt001d`, `PCKt001dbip`, `PCKt001e`, `PCKt001ejm`, `PCKt001f`, `PCKt001g`, `PCKt001h`, `PCKt001l`, `PCKt001n`, `PCKt001o`, `PCKt001p`, `PCKt001r`, `PCKt001s`, `PCKt001t`, `PCKt001v`, `PCKt001w`, `PCKt001x`, `PCKt001y`, `PCKt001yi`, `PCKt001ym`, `PCKt001ymi`, `PCKt001z`, `PCKt010`, `SERdbclass`, `SERdedadd`, `SERdsunits`, `SERuqpalletsize`, `SERuqwhse`, `SLPm010b`, `pckt022`, `pckt023`
- Screen labels (in page order): Capacity Code | Ink Cost/m² | Coverage % | pc1 | Material Grade | Supplier | Closure | Hand Holes | Stock Board | Printed? | Print Reference | V ON Flats? | Requires Scores | Deep Scores? | Colours | Length | Width | Height | Flap | Die Cut? | Die Forme Ref | Boxes Per Blank | W x | L x | ft²/Blank | Blanks/Stk Sheet | Description | Material | LIVE | Routing | View Specifications | Customer Reference | Customer Name | Deliver To | Style | Spec Ref | Account | Selling Price Unit | Bought In? | Scores | 1st Way | 2nd Way | Stock | Min Qty | Spec Qtys | Pallet Size/Qty | Bundled? | Max Pallet Height | Qty | Labels/Pallet | No. Straps | Overhang? | Shrink Wrap? | Shroud? | Status | Classification | Peel And Seal? | Restrictions | pc2 | Unit Weight | Kgs | FSC Compliance? | Notes | Barcode

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `focusfield` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `boughtin` | checkbox |  |  |  |
| `boughtintype` | select |  |  | Receive To Stock; Supplier Despatch |
| `stockunit` | text | 3 |  |  |
| `speclength` | text | 4 |  |  |
| `specwidth` | text | 4 |  |  |
| `specdepth` | text | 4 |  |  |
| `specflaps` | text | 4 |  |  |
| `diecut` | checkbox |  |  |  |
| `dieref` | text | 30 |  |  |
| `materialgrade` | text | 20 |  |  |
| `partno` | text | 20 |  |  |
| `speclengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `specwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 1³/16" ... |
| `specdepthfrac` | select |  |  | "; 1/16"; 1/8"; ³/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 1³/16" ... |
| `specflapsfrac` | select |  |  | "; 1/16"; 1/8"; ³/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 1³/16" ... |
| `stockboardgrade` | text | 20 |  |  |
| `stitchglue` | select |  |  | None; Stitch; Glue; Both; Either; Taped; Hot Glue |
| `internalexternal` | select |  |  | None; Internal; External; Both |
| `printed` | checkbox |  |  |  |
| `printmethod` | select |  |  | Flexo; Screen; Litho; Digital; Stamped |
| `printedsheetno` | text | 10 |  |  |
| `nocolours` | text | 2 |  |  |
| `colour1` | text | 20 |  |  |
| `colour2` | text | 20 |  |  |
| `colour3` | text | 20 |  |  |
| `colour4` | text | 20 |  |  |
| `colour5` | text | 20 |  |  |
| `colourcode1` | text | 8 |  |  |
| `colourcode2` | text | 10 |  |  |
| `colourcode3` | text | 10 |  |  |
| `colourcode4` | text | 10 |  |  |
| `colourcode5` | text | 10 |  |  |
| `inkcost` | text | 6 |  |  |
| `inkcoverage` | text | 3 |  |  |
| `suppname` | text | 35 |  |  |
| `boardref` | text | 15 |  |  |
| `nodecal` | text | 2 |  |  |
| `nochop` | text | 2 |  |  |
| `dimwidth1` | text | 5 |  |  |
| `dimlength1` | text | 5 |  |  |
| `dimsqm1` | text | 6 |  |  |
| `dimwidth2` | text | 5 |  |  |
| `dimlength2` | text | 5 |  |  |
| `dimsqm2` | text | 6 |  |  |
| `boxesperblank` | text | 3 | Y |  |
| `dimwidth1frac` | select |  |  | "; 1/16"; 1/8"; ³/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 1³/16" ... |
| `dimlength1frac` | select |  |  | "; 1/16"; 1/8"; ³/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 1³/16" ... |
| `handholes` | select |  |  | None; Full Cut; Cut And Creased; Slits |
| `vonflats` | checkbox |  |  |  |
| `requiresscores` | checkbox |  |  |  |
| `deepscores` | checkbox |  |  |  |
| `blankspersheet` | text | 2 | Y |  |
| `styledesc` | text | 40 |  |  |
| `speccustref` | text | 25 |  |  |
| `screenmsg` | text | 30 |  |  |
| `similarspecs` | hidden |  |  |  |
| `specref` | text | 6 |  |  |
| `specversion` | text | 3 | Y |  |
| `styleno` | text | 4 |  |  |
| `flute` | text | 1 |  |  |
| `qty1` | text | 8 |  |  |
| `qty2` | text | 8 |  |  |
| `qty3` | text | 8 |  |  |
| `qty4` | text | 8 |  |  |
| `qty5` | text | 8 |  |  |
| `qty6` | text | 8 |  |  |
| `flapsreqd` | hidden |  |  |  |
| `wspecversion` | hidden |  |  |  |
| `wspecref` | hidden |  |  |  |
| `needscosting` | hidden |  |  |  |
| `needssaving` | hidden |  |  |  |
| `custname` | text | 35 |  |  |
| `printid` | hidden |  |  |  |
| `palletsize` | select |  |  | Any; 48 x 40; 42 x 42; Own; Plastic; Fit Pallet; Heat Treated; Box; Special |
| `palletqty` | text | 6 |  |  |
| `bundled` | checkbox |  |  |  |
| `bundledqty` | text | 6 |  |  |
| `capacityinuse` | hidden |  |  |  |
| `minqty` | text | 7 | Y |  |
| `labsperpallet` | text | 2 |  |  |
| `nostraps` | text | 2 |  |  |
| `overhang` | checkbox |  |  |  |
| `shrinkwrap` | checkbox |  |  |  |
| `palletsinuse` | hidden |  |  |  |
| `manualdims` | hidden |  |  |  |
| `fromfield` | hidden |  |  |  |
| `docsexist` | hidden |  |  |  |
| `notesexist` | hidden |  |  |  |
| `altspecref` | text | 25 |  |  |
| `stockinuse` | hidden |  |  |  |
| `specdesc` | textarea |  |  |  |
| `specmaterial` | textarea |  |  |  |
| `stockqty` | text | 9 | Y |  |
| `viewstock` | hidden |  |  |  |
| `prevstockqty` | text | 9 | Y |  |
| `addstock` | hidden |  |  |  |
| `suspendresumeflag` | hidden |  |  |  |
| `maxheight` | text | 4 |  |  |
| `allowboughtintypes` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `qty7` | text | 8 |  |  |
| `qty8` | text | 8 |  |  |
| `qty9` | text | 8 |  |  |
| `qty10` | text | 8 |  |  |
| `extendedqtys` | hidden |  |  |  |
| `trimdecal` | hidden |  |  |  |
| `trimchop` | hidden |  |  |  |
| `custnotesexist` | hidden |  |  |  |
| `divstyletype` | hidden |  |  |  |
| `callcell` | hidden |  |  |  |
| `calledprog` | hidden |  |  |  |
| `deladdname` | text | 35 |  |  |
| `allowdelspec` | hidden |  |  |  |
| `convcode` | hidden |  |  |  |
| `delseq` | hidden |  |  |  |
| `firstwayscores` | text | 200 | Y |  |
| `secondwayscores` | text | 200 | Y |  |
| `showscores` | hidden |  |  |  |
| `quotestatus` | hidden |  |  |  |
| `routing` | text | 60 | Y |  |
| `specdets` | hidden |  |  |  |
| `creaseorpanel` | select |  |  | Crease To Crease; Panel |
| `showcreaseorpanel` | hidden |  |  |  |
| `suppledger` | text | 2 |  |  |
| `custledger` | text | 2 | Y |  |
| `newbuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `pricesbuttonlit` | hidden |  |  |  |
| `savebuttonlit` | hidden |  |  |  |
| `historybuttonlit` | hidden |  |  |  |
| `notesbuttonlit` | hidden |  |  |  |
| `reqsbuttonlit` | hidden |  |  |  |
| `docsbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `quotebuttonlit` | hidden |  |  |  |
| `specbuttonlit` | hidden |  |  |  |
| `ordersbuttonlit` | hidden |  |  |  |
| `resetbuttonlit` | hidden |  |  |  |
| `whsename` | text | 30 | Y |  |
| `samplebuttonlit` | hidden |  |  |  |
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
| `samplesexist` | hidden |  |  |  |
| `originbuttonlit` | hidden |  |  |  |
| `originsexist` | hidden |  |  |  |
| `enterspecdesc` | hidden |  |  |  |
| `mctrim` | hidden |  |  |  |
| `MsgText1` | hidden |  |  |  |
| `MsgText2` | hidden |  |  |  |
| `diecutchanged` | hidden |  |  |  |
| `suspendbuttonlit` | hidden |  |  |  |
| `resumebuttonlit` | hidden |  |  |  |
| `stockbuttonlit` | hidden |  |  |  |
| `classcode` | text | 2 |  |  |
| `classdesc` | text | 30 |  |  |
| `bipquotations` | hidden |  |  |  |
| `peelseal` | checkbox |  |  |  |
| `palletsizelit1` | hidden |  |  |  |
| `palletsizelit2` | hidden |  |  |  |
| `palletsizelit3` | hidden |  |  |  |
| `palletsizelit6` | hidden |  |  |  |
| `palletsizelit4` | hidden |  |  |  |
| `palletsizelit5` | hidden |  |  |  |
| `palletsizelit7` | hidden |  |  |  |
| `res1` | hidden |  |  |  |
| `res2` | hidden |  |  |  |
| `res3` | hidden |  |  |  |
| `res4` | hidden |  |  |  |
| `res5` | hidden |  |  |  |
| `restrictionsinuse` | hidden |  |  |  |
| `nodecal2` | text | 2 |  |  |
| `nochop2` | text | 2 |  |  |
| `boxesperblank2` | text | 3 | Y |  |
| `suppcode` | hidden |  |  |  |
| `palletsizelit8` | hidden |  |  |  |
| `palletsizelit9` | hidden |  |  |  |
| `linkmatstyle` | hidden |  |  |  |
| `palletpatdets` | hidden |  |  |  |
| `calculatepalletqty` | hidden |  |  |  |
| `costink` | hidden |  |  |  |
| `multistocklocns` | hidden |  |  |  |
| `location` | hidden |  |  |  |
| `crminuse` | hidden |  |  |  |
| `crmbuttonlit` | hidden |  |  |  |
| `inprogress` | hidden |  |  |  |
| `enqmode` | hidden |  |  |  |
| `warnstockboard` | hidden |  |  |  |
| `showweight` | hidden |  |  |  |
| `unitweight` | text | 8 |  |  |
| `twocomps` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `trimdecalfrac` | hidden |  |  |  |
| `trimchopfrac` | hidden |  |  |  |
| `maxheightfrac` | select |  |  | "; 1/16"; 1/8"; ³/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 1³/16" ... |
| `requestno` | hidden |  |  |  |
| `portalinuse` | hidden |  |  |  |
| `ordersinuse` | hidden |  |  |  |
| `baseshroud` | select |  |  | None; Base; Top; Base&Top |
| `boardspecialprices` | hidden |  |  |  |
| `pallet` | text | 20 | Y |  |
| `maintainpallets` | hidden |  |  |  |
| `showcolours` | hidden |  |  |  |
| `showaltspecref` | hidden |  |  |  |
| `divsmanualboard` | hidden |  |  |  |
| `archived` | hidden |  |  |  |
| `showboardref` | hidden |  |  |  |
| `refreshopns` | hidden |  |  |  |
| `formeregister` | hidden |  |  |  |
| `externaldims` | checkbox |  |  |  |
| `showexternaldims` | hidden |  |  |  |
| `routelocked` | hidden |  |  |  |
| `allowdieref` | hidden |  |  |  |
| `salescoord` | hidden |  |  |  |
| `fixpalletqty` | hidden |  |  |  |
| `fsccompliance` | checkbox |  |  |  |
| `fscinuse` | hidden |  |  |  |
| `fscrequired` | hidden |  |  |  |
| `fsccategory` | select |  |  | FSC MIX 70%; FSC MIX CREDIT; FSC RECYCLED CREDIT; FSC RECYCLED 85%; FSC RECYCLED 100%; FSC 100% |
| `specnotesinuse` | hidden |  |  |  |
| `specnotes` | textarea |  |  |  |
| `barcoderef` | text | 6 |  |  |
| `showbarcoderef` | hidden |  |  |  |
| `priorfsc` | hidden |  |  |  |
| `twodims` | hidden |  |  |  |
| `qtyset` | hidden |  |  |  |
| `allowrequiresscores` | hidden |  |  |  |
| `multiwhseinuse` | hidden |  |  |  |
| `warehousecode` | hidden |  |  |  |
| `material` | hidden |  |  |  |
| `stockboard` | hidden |  |  |  |
| `dimwidth2frac` | select |  |  | "; 1/16"; 1/8"; ³/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 1³/16" ... |
| `dimlength2frac` | select |  |  | "; 1/16"; 1/8"; ³/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 1³/16" ... |
| `impdecimal` | hidden |  |  |  |

Buttons: `stockbutton`, `suspendbutton`, `resumebutton`, `backbutton`, `newbutton`, `resetbutton`, `savebutton`, `pricesbutton`, `notesbutton`, `samplebutton`, `historybutton`, `docsbutton`, `quotebutton`, `specbutton`, `ordersbutton`, `updatebutton`, `reqsbutton`, `originbutton`, `crmbutton`

