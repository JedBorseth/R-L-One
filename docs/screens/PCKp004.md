# PCKp004

Quotations print selection.

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKp004`

- Title: orderlineBOX - PCKp004
- Actions in the page script: `Display`, `Next`, `Prev`, `Proceed`, `SearchSpec`, `ValidateCustCode`, `ValidateCustLed`, `ValidateSpecref`
- Confirm prompts: -
- Programs it links to: `PCKSERcustomer`, `PCKSERuqspec`, `PCKe001`, `PCKp004a`, `PCKt001`
- Screen labels (in page order): Telephone/Fax Numbers | Print Quotations | Account | Address | Customer Specifications | Spec Ref | Date | Customer Reference | Dimensions/Description | Quantity | Sel.

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `custledger` | text | 2 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 |  |  |
| `focusfield` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `screenmsg` | text | 11 |  |  |
| `wspecversion` | hidden |  |  |  |
| `wspecref` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `custadd1` | text | 35 | Y |  |
| `custadd2` | text | 35 | Y |  |
| `custadd3` | text | 35 | Y |  |
| `custadd4` | text | 35 | Y |  |
| `custpcode` | text | 8 | Y |  |
| `custtelno` | text | 20 | Y |  |
| `custfaxno` | text | 20 | Y |  |
| `headerbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `specref` | text | 6 |  |  |
| `extracttype` | select |  |  | Customer Specs Only; Customer and Stocked Specs; Stocked Specs Only; Stocked Specs - Special Prices |
| `prevrecs` | hidden |  |  |  |
| `morerecs` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `firstkey` | hidden |  |  |  |
| `lastkey` | hidden |  |  |  |
| `cursub` | hidden |  |  |  |
| `cursel` | hidden |  |  |  |
| `cckey` | hidden |  |  |  |
| `maxsub` | hidden |  |  |  |
| `calledprog` | hidden |  |  |  |
| `convcode` | hidden |  |  |  |
| `stockcust` | hidden |  |  |  |

Buttons: `updatebutton`, `headerbutton`

