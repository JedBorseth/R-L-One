# sales-enquiries

Specifications by customer and search specifications by size (filter forms).

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKe006`

- Title: orderlineBOX - PCKm012
- Actions in the page script: `Next`, `Prev`, `Refresh`, `ValidateCustCode`
- Confirm prompts: -
- Programs it links to: `PCKSERcustomer`, `PCKe006`, `PCKt001`, `PCKt010`
- Screen labels (in page order): Spec Ref | Alt Spec Ref | Date | Customer | Customer Reference | Style | Dimensions/Description | Material | Status | Stock | Specifications

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `storespec` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `firstkey` | hidden |  |  |  |
| `lastkey` | hidden |  |  |  |
| `morerecs` | hidden |  |  |  |
| `prevrecs` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `custcode` | text | 10 |  |  |
| `custledger` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `storepartno` | hidden |  |  |  |
| `specnotesinuse` | hidden |  |  |  |
| `convcode` | hidden |  |  |  |
| `stockedonly` | select |  |  | All Specs; Specs With Stock |

Repeated (table) columns: `sub` (hidden x99), `specno` (text x99), `tablealtspecref` (text x99), `specdate` (text x99), `speccustomer` (text x99), `specref` (hidden x99), `partno` (hidden x99), `speccustref` (text x99), `specstyle` (text x99), `specdesc` (text x99), `specmaterial` (text x99), `specstatus` (text x99), `stock` (text x99)

## Page `PCKe027`

- Title: orderlineBOX - PCKm012
- Actions in the page script: `Display`, `Next`, `Prev`
- Confirm prompts: -
- Programs it links to: `PCKe027`, `PCKt001`, `PCKt010`
- Screen labels (in page order): Spec Ref | Alt Spec Ref | Date | Customer | Customer Reference | Style | Dimensions | Difference | Material | Status | Stock | Search Specifications By Size | Tolerance +/- (inches)

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `storespec` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `firstkey` | hidden |  |  |  |
| `lastkey` | hidden |  |  |  |
| `morerecs` | hidden |  |  |  |
| `prevrecs` | hidden |  |  |  |
| `custledger` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `storepartno` | hidden |  |  |  |
| `speclen` | text | 4 |  |  |
| `specwid` | text | 4 |  |  |
| `specdep` | text | 4 |  |  |
| `tolerence` | text | 3 |  |  |
| `displaybuttonlit` | hidden |  |  |  |

Buttons: `displaybutton`

