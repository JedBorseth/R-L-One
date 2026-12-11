# PCKm018

Classification types (target margin range, nominal).

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKm018`

- Title: 
- Actions in the page script: `Delete`, `Update`, `ValidateClass`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `SERdbclass`
- Screen labels (in page order): Maintain Sales Classification Types | Code | Description | Margin % | To

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `frommargin` | text | 6 |  |  |
| `searchfield` | hidden |  |  |  |
| `classcode` | text | 2 |  |  |
| `desc` | text | 30 |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `tomargin` | text | 6 |  |  |
| `classtype` | hidden |  |  |  |
| `nominal` | text | 6 |  |  |

Buttons: `updatebutton`, `deletebutton`

