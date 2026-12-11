# PCKt001ej

Works order (job) screen: routing table, status, job sheet print, planned dates, completion. Opened from Job Status (PCKt024) on a ZZTEST works order.

Sanitized inventory from read-only opens of the live system (2026-12-11, production & planning research; Refresh/Validate*/Display only, test customer ZZTEST). Field names, types and sizes only; no record values. Meaning: docs/functional/02-production-planning.md.

- Actions in the page script: `Cancel`, `Complete`, `CompleteOpn`, `Delete`, `Print`, `PrintOutWork`, `Refresh`, `SetSpecRoute`, `UpdatePlannedDate`
- Confirm prompts: Change Order Status - Are You Sure? | PLEASE CONFIRM? | Set Spec Route As Per Order - Are You Sure? | This Will Close Works Order and Clear Remaining Order Schedule - Are You Sure? | WARNING THIS WILL CLEAR ALL BOOKINGS AND RESET STOCK - ARE YOU SURE? | WARNING THIS WILL DELETE THE WORKS ORDER - ARE YOU SURE?
- Programs it links to: `PCKt001`, `PCKt001e`, `PCKt001eja`, `PCKt001ejb`, `PCKt001ejm`, `PCKt001ejn`, `PCKt001ejx`, `PCKt001h`, `PCKt003`, `PCKt011`, `PCKt024`

| Field | Type | Max | Read-only | Repeats (table column) |
| --- | --- | --- | --- | --- |
| `custledger` | text | 2 | yes |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | yes |  |
| `screenmsg` | text | 11 |  |  |
| `specref` | text | 6 | yes |  |
| `specversion` | text | 3 | yes |  |
| `styleno` | text | 6 | yes |  |
| `flute` | text | 1 | yes |  |
| `speccustref` | text | 20 | yes |  |
| `material` | text | 20 | yes |  |
| `suppcode` | text | 10 | yes |  |
| `suppledger` | text | 2 |  |  |
| `speclength` | text | 4 | yes |  |
| `specwidth` | text | 4 | yes |  |
| `specdepth` | text | 4 | yes |  |
| `specflaps` | text | 4 | yes |  |
| `internalexternal` | select |  |  |  |
| `stitchglue` | select |  |  |  |
| `wspecref` | hidden |  |  |  |
| `wspecversion` | hidden |  |  |  |
| `opnseq` | text | 3 | yes | 4 |
| `mc` | text | 3 | yes | 4 |
| `mcdesc` | text | 30 | yes | 4 |
| `opncode` | text | 3 | yes | 4 |
| `planneddate` | text | 8 | yes | 4 |
| `plannedqty` | text | 8 | yes | 4 |
| `loadedqty` | text | 8 | yes | 4 |
| `bookedqty` | text | 8 | yes | 4 |
| `matissdate` | text | 8 | yes | 4 |
| `prodbookdate` | text | 8 | yes | 4 |
| `sub` | hidden |  |  | 4 |
| `wipkey` | hidden |  |  | 4 |
| `boardorder` | hidden |  |  |  |
| `custname` | text | 35 | yes |  |
| `oneline` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `storekey` | hidden |  |  |  |
| `storewipkey` | hidden |  |  |  |
| `showdoc1` | hidden |  |  |  |
| `selopnseq` | hidden |  |  |  |
| `routeamended` | hidden |  |  |  |
| `allowdelspec` | hidden |  |  |  |
| `deladdname` | text | 35 | yes |  |
| `specdesc` | textarea |  | yes |  |
| `specmaterial` | text | 40 |  |  |
| `headerbuttonlit` | hidden |  |  |  |
| `issuebuttonlit` | hidden |  |  |  |
| `bookingsbuttonlit` | hidden |  |  |  |
| `machinesbuttonlit` | hidden |  |  |  |
| `refreshbuttonlit` | hidden |  |  |  |
| `printbuttonlit` | hidden |  |  |  |
| `addbuttonlit` | hidden |  |  |  |
| `showdoc2` | hidden |  |  |  |
| `showdoc3` | hidden |  |  |  |
| `enqmode` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `speclengthfrac` | select |  |  |  |
| `specwidthfrac` | select |  |  |  |
| `specdepthfrac` | select |  |  |  |
| `specflapsfrac` | select |  |  |  |
| `notesbuttonlit` | hidden |  |  |  |
| `printid2` | hidden |  |  |  |
| `calledin` | hidden |  |  |  |
| `completebuttonlit` | hidden |  |  |  |
| `showstock` | hidden |  |  |  |
| `orderstock` | text | 9 | yes |  |
| `despatches` | hidden |  |  |  |
| `specbuttonlit` | hidden |  |  |  |
| `cancelbuttonlit` | hidden |  |  |  |
| `allowdelete` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `returnerror` | hidden |  |  |  |
| `impdecimal` | hidden |  |  |  |
| `newdate` | hidden |  |  |  |
| `allowdatechange` | hidden |  |  |  |
