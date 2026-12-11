# sales-maintenance-lists

Sales reference maintenance screens: CRM tasks, delivery codes, delivery post codes, reps, areas, market codes, sectors, enquiry sources, lapsed reasons, portal customers, stock board prices.

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKm022`

- Title: 
- Actions in the page script: `Delete`, `Update`, `ValidateTask`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKm022`, `SERcrmtask`
- Screen labels (in page order): Maintain Tasks | Task Code | Description | Initial Default Task?

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `searchfield` | hidden |  |  |  |
| `task` | text | 2 |  |  |
| `desc` | text | 40 |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `defaulttask` | checkbox |  |  |  |

Buttons: `updatebutton`, `deletebutton`

## Page `PCKm017`

- Title: 
- Actions in the page script: `Delete`, `Search`, `Update`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKm017`, `SERdecarr`, `SERdsunits`
- Screen labels (in page order): Maintain Delivery Codes | Code | Description | Price/Per

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `delivcode` | text | 1 |  |  |
| `desc` | text | 40 |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `price` | text | 9 |  |  |
| `stockunit` | text | 3 |  |  |
| `focusfield` | hidden |  |  |  |

Buttons: `updatebutton`, `deletebutton`

## Page `PCKm020`

- Title: 
- Actions in the page script: `Delete`, `Update`, `ValidatePcode`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKSERuqpcodes`, `PCKm020`, `SERdsunits`
- Screen labels (in page order): Maintain Delivery Post Codes | All Codes? | Post Code | Delivery Code | Price/Per | Colour

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `searchfield` | hidden |  |  |  |
| `pcode` | text | 8 |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `allpcodes` | checkbox |  |  |  |
| `delcode` | select |  |  | None Selected; 1- ABBY - Abbotsford / Local - 0.000/; 2- BBY - Burnaby - 0.000/; 3- CWK - Chilliwack - 0.000/; 4- DLT - Delta - 0.000/; 5- LNG - Langley - 0.000/; 6- MSN - Mission - 0.000/; 7- NVCR - N Van - 0.000/; 8- PoCo - Port Coquitlam - 0.000/; 9- RMD - Richmond - 0.000/; A- SRYN - N Surrey - 0.000/; B- SRYS - S Surrey - 0.000/; C- VNCR - Vancouver - 0.000/; D- PU - Pick Up - 0.000/ ... |
| `focusfield` | hidden |  |  |  |
| `lastdelcode` | hidden |  |  |  |
| `price` | text | 9 |  |  |
| `stockunit` | text | 3 |  |  |
| `pcodecolour` | select |  |  | Orange; Pink; Yellow; Green; Purple; Red; Blue; N/A |
| `usepcodecolours` | hidden |  |  |  |

Buttons: `updatebutton`, `deletebutton`

## Page `SLPm001`

- Title: 
- Actions in the page script: `Delete`, `SearchREP`, `Update`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `SERdbreps`, `SLPm001`
- Screen labels (in page order): Maintain Reps | Code | Name | Initials

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `repsinitials` | text | 4 |  |  |
| `searchfield` | hidden |  |  |  |
| `repscode` | text | 2 |  |  |
| `repsname` | text | 18 |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `progtype` | hidden |  |  |  |
| `salescoordcode` | hidden |  |  |  |

Buttons: `updatebutton`, `deletebutton`

## Page `SLPm002`

- Title: 
- Actions in the page script: `Delete`, `SearchAREA`, `Update`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `SERdbareas`, `SLPm002`
- Screen labels (in page order): Maintain Areas | Description | Code

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `searchfield` | hidden |  |  |  |
| `areacode` | text | 6 |  |  |
| `areadescription` | text | 18 |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |

Buttons: `updatebutton`, `deletebutton`

## Page `SLPm003`

- Title: 
- Actions in the page script: `Delete`, `SearchMKT`, `Update`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `SERdbmkts`, `SLPm003`
- Screen labels (in page order): Maintain Market Codes | Code | Description | Nominal Codes

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `searchfield` | hidden |  |  |  |
| `description` | text | 15 |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `nom1` | text | 3 |  |  |
| `nom2` | text | 3 |  |  |
| `nom3` | text | 3 |  |  |
| `nom4` | text | 3 |  |  |
| `nom5` | text | 3 |  |  |
| `mkt` | text | 1 |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `olbox` | hidden |  |  |  |
| `mktgrp` | text | 2 |  |  |

Buttons: `updatebutton`, `deletebutton`

## Page `PCKm034`

- Title: 
- Actions in the page script: `Delete`, `Update`, `ValidateCode`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKSERdbsector`, `PCKm034`
- Screen labels (in page order): Maintain Sectors | Sector | Description

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `sector` | text | 4 |  |  |
| `desc` | text | 40 |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |

Buttons: `updatebutton`, `deletebutton`

## Page `PCKm035`

- Title: 
- Actions in the page script: `Delete`, `Update`, `ValidateCode`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKSERdbsource`, `PCKm035`
- Screen labels (in page order): Maintain Enquiry Sources | Source | Description

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `enquirysource` | text | 4 |  |  |
| `desc` | text | 40 |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |

Buttons: `updatebutton`, `deletebutton`

## Page `PCKm036`

- Title: 
- Actions in the page script: `Delete`, `Update`, `ValidateCode`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKSERdblapsed`, `PCKm036`
- Screen labels (in page order): Maintain Lapsed Reasons | Reason | Description

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `lapsed` | text | 4 |  |  |
| `desc` | text | 40 |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |

Buttons: `updatebutton`, `deletebutton`

## Page `PCKm029`

- Title: orderlineBOX - PCKm012
- Actions in the page script: -
- Confirm prompts: -
- Programs it links to: `PCKm029`, `SLPm010p`
- Screen labels (in page order): Customer Logon | Customer Name | Last Logon | Disabled | Customer Portal Users

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `storelogon` | hidden |  |  |  |
| `printid` | hidden |  |  |  |

## Page `PCKm007`

- Title: orderlineBOX - PCKm007
- Actions in the page script: `AddBoard`, `Delete`, `Minimum`, `Next`, `Prev`, `Price`, `Print`, `Recost`, `Ref`, `Reorder`, `Restart`, `ValidateMaterial`
- Confirm prompts: ARE YOU REALLY SURE? | DELETE Stock Board - Are You Sure? | WARNING This will recacluate the Material Costs of all Specs that use these Stock Boards - CONTINUE?
- Programs it links to: `PCKSERuqmatp`, `PCKm007`, `PCKt010`, `WIPw001`
- Screen labels (in page order): Board Grade | Size | Board Ref | Price/Sheet | Stock | Minimum | ReOrder | On Order | Maintain Stock Board | Board | Add New Board

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `firstkey` | hidden |  |  |  |
| `lastkey` | hidden |  |  |  |
| `morerecs` | hidden |  |  |  |
| `prevrecs` | hidden |  |  |  |
| `errormesg` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `partno` | text | 20 |  |  |
| `storepart` | hidden |  |  |  |
| `storeprice` | hidden |  |  |  |
| `material` | text | 20 |  |  |
| `dimwidth` | text | 5 |  |  |
| `dimlength` | text | 5 |  |  |
| `price` | text | 9 |  |  |
| `focusfield` | hidden |  |  |  |
| `storesub` | hidden |  |  |  |
| `focussub` | hidden |  |  |  |
| `suppledger` | hidden |  |  |  |
| `suppcode` | hidden |  |  |  |
| `addboardbuttonlit` | hidden |  |  |  |
| `restartbuttonlit` | hidden |  |  |  |
| `printbuttonlit` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `imperial` | hidden |  |  |  |
| `dimlengthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `dimwidthfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `boardref` | text | 14 |  |  |
| `storeref` | hidden |  |  |  |
| `recostbuttonlit` | hidden |  |  |  |
| `impdecimal` | hidden |  |  |  |

Repeated (table) columns: `sub` (hidden x18), `tablepart` (hidden x18), `tablegrade` (text x18), `tablesize` (text x18), `tableref` (text x18), `tableprice` (text x18), `tablestock` (text x18), `tableminimum` (text x18), `tablereorder` (text x18), `tableonorder` (text x18)

Buttons: `restartbutton`, `addboardbutton`, `printboardbutton`, `recostbutton`

