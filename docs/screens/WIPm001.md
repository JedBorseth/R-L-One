# WIPm001

Cost centres (material/overhead percentages, budgets).

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `WIPm001_DEF`

- Title: 
- Actions in the page script: `Delete`, `Search`, `Update`, `ValidateLocation`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `SERdescfile`, `SERuqlocn`
- Screen labels (in page order): Maintain Cost Centres | Cost Centre | Description | Default? | Default Stock Location | Daily Despatches Budget | Daily Order Intake Budget

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `searchfield` | hidden |  |  |  |
| `costcentre` | text | 3 |  |  |
| `costdesc` | text | 30 |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `materiallit` | text | 10 | Y |  |
| `trinitylit` | text | 10 | Y |  |
| `subcontlit` | text | 10 | Y |  |
| `overheadlit` | text | 10 | Y |  |
| `material` | text | 4 |  |  |
| `trinity` | text | 4 |  |  |
| `subcont` | text | 4 |  |  |
| `overhead` | text | 4 |  |  |
| `percs` | hidden |  |  |  |
| `defaultcc` | checkbox |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `location` | text | 6 |  |  |
| `multistocklocns` | hidden |  |  |  |
| `orderbudget` | text | 8 |  |  |
| `despatchesbudget` | text | 8 |  |  |

Buttons: `deletebutton`, `updatebutton`

