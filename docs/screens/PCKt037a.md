# PCKt037a

Shopfloor Data Collection run screen: timers (setup/production/downtime), bookings with waste, material panel, quality checks. Opened from a ZZTEST work-to row (Action=Refresh).

Sanitized inventory from read-only opens of the live system (2026-12-11, production & planning research; Refresh/Validate*/Display only, test customer ZZTEST). Field names, types and sizes only; no record values. Meaning: docs/functional/02-production-planning.md.

- Actions in the page script: `BookedQty`, `Cancel`, `Docs`, `NoPallets`, `PalletQty`, `Print`, `StartProd`, `StartSetup`, `Stop`, `Update`, `ValidateLocation`
- Confirm prompts: Start Production Time Recording? | Start Setup Time Recording? | Stop Recording? | This Will Cancel The Last Booking? | To Start Recording Select A Reason
- Programs it links to: `PCKt001`, `PCKt001h`, `PCKt011a`, `PCKt037`, `SERdescfile`, `SERuqlocn`

| Field | Type | Max | Read-only | Repeats (table column) |
| --- | --- | --- | --- | --- |
| `custledger` | text | 2 | yes |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | yes |  |
| `screenmsg` | text | 11 |  |  |
| `specref` | text | 6 | yes |  |
| `styleno` | text | 6 | yes |  |
| `flute` | text | 1 | yes |  |
| `speccustref` | text | 20 | yes |  |
| `material` | text | 20 | yes |  |
| `suppledger` | text | 2 |  |  |
| `speclength` | text | 4 | yes |  |
| `specwidth` | text | 4 | yes |  |
| `specdepth` | text | 4 | yes |  |
| `internalexternal` | select |  |  |  |
| `stitchglue` | select |  |  |  |
| `palletsize` | text | 15 | yes |  |
| `palletqty` | text | 6 | yes |  |
| `bundleqty` | text | 6 | yes |  |
| `wspecref` | hidden |  |  |  |
| `wspecversion` | hidden |  |  |  |
| `tablemc` | text | 3 | yes | 2 |
| `tablemcdesc` | text | 30 | yes | 2 |
| `tableplannedqty` | text | 8 | yes | 2 |
| `tableloadedqty` | text | 8 | yes | 2 |
| `tablebookedqty` | text | 8 | yes | 2 |
| `tableoutqty` | text | 8 | yes | 2 |
| `startdate` | text | 8 | yes | 2 |
| `tablestarttime` | text | 7 | yes | 2 |
| `tableprodtime` | text | 6 | yes | 2 |
| `tableendtime` | text | 7 | yes | 2 |
| `boardorder` | hidden |  |  |  |
| `custname` | text | 35 |  |  |
| `oneline` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `storekey` | hidden |  |  |  |
| `storewipkey` | hidden |  |  |  |
| `showdoc1` | hidden |  |  |  |
| `allowdelspec` | hidden |  |  |  |
| `deladdname` | text | 35 |  |  |
| `headerbuttonlit` | hidden |  |  |  |
| `mcoperator` | select |  |  |  |
| `printbuttonlit` | hidden |  |  |  |
| `showdoc2` | hidden |  |  |  |
| `showdoc3` | hidden |  |  |  |
| `updated` | hidden |  |  |  |
| `specversion` | text | 3 | yes |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  |  |
| `specwidthfrac` | select |  |  |  |
| `specdepthfrac` | select |  |  |  |
| `specflapsfrac` | select |  |  |  |
| `runinprogress` | hidden |  |  |  |
| `printid2` | hidden |  |  |  |
| `specbuttonlit` | hidden |  |  |  |
| `worktokey` | hidden |  |  |  |
| `returnerror` | hidden |  |  |  |
| `machine` | hidden |  |  |  |
| `costcentre` | hidden |  |  |  |
| `runstarttime` | hidden |  |  |  |
| `runendtime` | hidden |  |  |  |
| `recsetup` | text | 7 | yes |  |
| `recprod` | text | 7 | yes |  |
| `recdown` | text | 7 | yes |  |
| `reasoncode` | text | 3 | yes |  |
| `reasondesc` | text | 30 | yes |  |
| `stophrs` | hidden |  |  |  |
| `stopmins` | hidden |  |  |  |
| `stopsecs` | hidden |  |  |  |
| `timestopped` | hidden |  |  |  |
| `runtype` | hidden |  |  |  |
| `check1operator` | text | 10 |  |  |
| `check2operator` | text | 10 |  |  |
| `check3operator` | text | 10 |  |  |
| `check4operator` | text | 10 |  |  |
| `check5operator` | text | 10 |  |  |
| `matl1` | text | 20 | yes |  |
| `matlreqd1` | text | 8 | yes |  |
| `matlreqd2` | text | 8 | yes |  |
| `matlissd1` | text | 8 |  |  |
| `matldamg1` | text | 8 |  |  |
| `matlshort1` | text | 8 |  |  |
| `matl2` | text | 20 | yes |  |
| `matlissd2` | text | 8 |  |  |
| `matldamg2` | text | 8 |  |  |
| `matlshort2` | text | 8 |  |  |
| `matllocn1` | text | 10 | yes |  |
| `matlstock1` | text | 8 | yes |  |
| `matllocn2` | text | 6 | yes |  |
| `matlstock2` | text | 8 | yes |  |
| `bookedqty` | text | 8 |  |  |
| `scrappedqty` | text | 8 |  |  |
| `opncomplete` | checkbox |  |  |  |
| `printlabels` | checkbox |  |  |  |
| `location` | text | 10 |  |  |
| `palletstotqty` | text | 8 | yes |  |
| `lastopn` | hidden |  |  |  |
| `focussub` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `passesperhour` | text | 8 | yes |  |
| `elapsedhrs` | hidden |  |  |  |
| `totalbookedqty` | text | 8 | yes |  |
| `totalplannedqty` | text | 8 | yes |  |
| `totalscrappedqty` | text | 8 | yes |  |
| `totaloutstandingqty` | text | 8 | yes |  |
| `autoissue` | hidden |  |  |  |
| `multistocklocns` | hidden |  |  |  |
| `matlopn` | hidden |  |  |  |
| `docsbuttonlit` | hidden |  |  |  |
| `docsexist` | hidden |  |  |  |
| `jobnotes` | textarea |  | yes |  |
| `reqnotes` | textarea |  | yes |  |
| `dieref` | text | 15 | yes |  |
| `dielocn` | text | 15 | yes |  |
| `boxesperblank` | text | 3 | yes |  |
| `totmatl1` | text | 20 | yes |  |
| `totmatl1reqd` | text | 7 | yes |  |
| `totmatl1issd` | text | 7 | yes |  |
| `totmatl2` | text | 20 | yes |  |
| `totmatl2reqd` | text | 7 | yes |  |
| `totmatl2issd` | text | 7 | yes |  |
| `totmatl1out` | text | 7 | yes |  |
| `totmatl2out` | text | 7 | yes |  |
| `booktype` | hidden |  |  |  |
| `complete` | hidden |  |  |  |
| `qccheck1` | text | 10 | yes |  |
| `qccheck2` | text | 10 | yes |  |
| `qccheck3` | text | 10 | yes |  |
| `qccheck4` | text | 10 | yes |  |
| `qccheck5` | text | 10 | yes |  |
| `newmaterial` | hidden |  |  |  |
| `matltype` | hidden |  |  |  |
| `lastlocn` | hidden |  |  |  |
| `lastbookqty` | hidden |  |  |  |
| `lastscrapqty` | hidden |  |  |  |
| `lastloadqty` | hidden |  |  |  |
| `lastmatworkkey` | hidden |  |  |  |
| `mcopcode` | hidden |  |  |  |
| `mcopname` | hidden |  |  |  |
