# PCKt015

Approve Prices list.

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKt015`

- Title: orderlineBOX - PCKm012
- Actions in the page script: `Display`
- Confirm prompts: -
- Programs it links to: `PCKt001`
- Screen labels (in page order): Approve Specifications | Start Spec No

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `storespec` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `startspec` | text | 6 |  |  |
| `displaybuttonlit` | hidden |  |  |  |

Repeated (table) columns: `prevrecs` (hidden x2), `morerecs` (hidden x2)

Buttons: `displaybutton`

