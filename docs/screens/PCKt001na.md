# PCKt001na

CRM task (account or spec task).

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKt001na`

- Title: orderlineBOX - PCKt001dqa
- Actions in the page script: `Delete`, `OrderCharts`, `SpecCharts`, `Update`, `ValidateCustomer`, `ValidateSpecref`, `ValidateTask`, `ValidateUser`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKSERcustomer`, `PCKSERuqspec`, `PCKe008`, `PCKt001`, `PCKt001eb`, `PCKt001ebp`, `PCKt001gs`, `PCKt001h`, `PCKt001n`, `SERcrmtask`, `SERdzuser`
- Screen labels (in page order): Material | Description | Dimensions | Address | Last Spec Date | Last Order Date | Maintain CRM Actions | Spec Ref | Account | Style | Customer Reference | Customer Name | Action Details | Notes | Task | Task Due Date | Task User | Task Complete? | Completion Action | Created On | Created By | Document | Potential Value | Success Rating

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
| `material` | text | 35 |  |  |
| `noncorrdesc` | textarea |  | Y |  |
| `corrdesc` | text | 40 | Y |  |
| `dims` | text | 40 | Y |  |
| `custadd1` | text | 35 | Y |  |
| `custadd2` | text | 35 | Y |  |
| `custadd3` | text | 35 | Y |  |
| `custadd4` | text | 35 | Y |  |
| `custpcode` | text | 8 | Y |  |
| `specdd` | text | 2 | Y |  |
| `specmm` | text | 2 | Y |  |
| `specyy` | text | 2 | Y |  |
| `orderyy` | text | 2 | Y |  |
| `orderdd` | text | 2 | Y |  |
| `ordermm` | text | 2 | Y |  |
| `updated` | hidden |  |  |  |
| `custname` | text | 35 |  |  |
| `returnerror` | hidden |  |  |  |
| `noncorrugated` | hidden |  |  |  |
| `notes` | textarea |  |  |  |
| `suppledger` | hidden |  |  |  |
| `storekey` | hidden |  |  |  |
| `allowdelspec` | hidden |  |  |  |
| `custledger` | text | 2 | Y |  |
| `matsuppledger` | text | 2 |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `duedd` | text | 2 |  |  |
| `duemm` | text | 2 |  |  |
| `dueyy` | text | 2 |  |  |
| `checkdate` | hidden |  |  |  |
| `datetype` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `compdd` | text | 2 | Y |  |
| `compmm` | text | 2 | Y |  |
| `compyy` | text | 2 | Y |  |
| `compaction` | select |  |  | Complete Task; Complete/Raise New Task; Complete/Set Spec To Live; Complete/Set Spec To Dead; Complete/Create Order |
| `createddd` | text | 2 | Y |  |
| `createdmm` | text | 2 | Y |  |
| `createdyy` | text | 2 | Y |  |
| `createdbyname` | text | 30 | Y |  |
| `task` | text | 2 |  |  |
| `desc` | text | 40 |  |  |
| `userlogin` | text | 10 |  |  |
| `complete` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `whatnext` | hidden |  |  |  |
| `actionno` | hidden |  |  |  |
| `potvalue` | text | 7 | Y |  |
| `rating` | select |  |  | 0%; 10%; 20%; 25%; 33%; 50%; 66%; 75%; 80%; 90%; 100% |
| `printid` | hidden |  |  |  |
| `docpath` | text | 100 |  |  |
| `browsebutton` | file |  |  |  |
| `virtualdir` | hidden |  |  |  |
| `virtdocdir` | hidden |  |  |  |
| `physdocdir` | hidden |  |  |  |
| `calledprog` | hidden |  |  |  |
| `crmtype` | hidden |  |  |  |
| `wspecref` | hidden |  |  |  |
| `wspecversion` | hidden |  |  |  |
| `boughtin` | hidden |  |  |  |
| `custcompaction` | select |  |  |  |
| `taskcomplete` | checkbox |  |  |  |
| `usadate` | hidden |  |  |  |

Buttons: `specbutton`, `orderbutton`, `deletebutton`, `backbutton`, `updatebutton`

