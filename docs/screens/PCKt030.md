# PCKt030

Batch Order Entry.

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKt030`

- Title: orderlineBOX - PCKt030
- Actions in the page script: `New`, `Print`, `Update`, `ValidateBatchOrder`, `ValidateCustomer`, `ValidateDelseq`, `ValidateSpecref`
- Confirm prompts: -
- Programs it links to: `PCKSERcustomer`, `PCKSERuqspec`, `PCKm015a`, `PCKt001`, `PCKt001eb`, `SERdebatchhead`, `SERdedadd`
- Screen labels (in page order): Order No | Product | Description | Customer Reference | Selling Price | Unit | Quantity | Maintain Batch Orders | Customer | Address | Customer Order | Delivery Address No | Items | Required Date | Plan Date | Board Required Date | Batch No | Add Spec Order | Special Instructions

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `screenmsg` | text | 11 |  |  |
| `oneline` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `custaddress` | textarea |  | Y |  |
| `checkdate` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `storeitem` | hidden |  |  |  |
| `delseq` | text | 4 |  |  |
| `custcode` | text | 10 |  |  |
| `deladdress` | textarea |  | Y |  |
| `custorder` | text | 25 |  |  |
| `convcode` | hidden |  |  |  |
| `custledger` | hidden |  |  |  |
| `itemflag` | hidden |  |  |  |
| `partno` | hidden |  |  |  |
| `multifactories` | hidden |  |  |  |
| `itemtype` | hidden |  |  |  |
| `datetype` | hidden |  |  |  |
| `newbuttonlit` | hidden |  |  |  |
| `acknbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `newdeladdbuttonlit` | hidden |  |  |  |
| `extracharges` | hidden |  |  |  |
| `labelbuttonlit` | hidden |  |  |  |
| `orddd` | text | 2 |  |  |
| `ordmm` | text | 2 |  |  |
| `ordyy` | text | 2 |  |  |
| `specversion` | hidden |  |  |  |
| `narrative` | hidden |  |  |  |
| `storekey` | hidden |  |  |  |
| `despbuttonlit` | hidden |  |  |  |
| `duedd` | text | 2 | Y |  |
| `duemm` | text | 2 | Y |  |
| `dueyy` | text | 2 | Y |  |
| `plandd` | text | 2 |  |  |
| `planmm` | text | 2 |  |  |
| `planyy` | text | 2 |  |  |
| `batchorder` | text | 8 |  |  |
| `specref` | text | 6 |  |  |
| `wspecversion` | hidden |  |  |  |
| `wspecref` | hidden |  |  |  |
| `callorder` | hidden |  |  |  |
| `storespec` | hidden |  |  |  |
| `usadate` | hidden |  |  |  |
| `specinst` | textarea |  |  |  |

Buttons: `newdeladd`, `newbutton`, `updatebutton`, `acknbutton`

