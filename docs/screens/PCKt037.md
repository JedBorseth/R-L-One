# PCKt037

Shopfloor Data Collection: a machine's work-to list in run order; SwapMC pulls another job onto this machine. Opened empty.

Sanitized inventory from read-only opens of the live system (2026-12-11, production & planning research; Refresh/Validate*/Display only, test customer ZZTEST). Field names, types and sizes only; no record values. Meaning: docs/functional/02-production-planning.md.

- Actions in the page script: `Print`, `SwapMC`, `ValidateMC`, `ValidateOrder`
- Confirm prompts: none
- Programs it links to: `PCKt037a`, `SERdescfile`

| Field | Type | Max | Read-only | Repeats (table column) |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `showtable` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `printbuttonlit` | hidden |  |  |  |
| `usadate` | hidden |  |  |  |
| `machine` | text | 3 |  |  |
| `machinedesc` | text | 30 | yes |  |
| `searchflag` | hidden |  |  |  |
| `costcentre` | hidden |  |  |  |
| `worktokey` | hidden |  |  |  |
| `loggedmc` | hidden |  |  |  |
| `neworder` | text | 8 |  |  |
| `newcustref` | text | 25 | yes |  |
| `neworderdets` | text | 40 | yes |  |
| `showneworder` | hidden |  |  |  |
| `swapmesg` | hidden |  |  |  |
| `swapkey` | hidden |  |  |  |
