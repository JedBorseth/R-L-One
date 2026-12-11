# PCKt022

Customer portal quote and order requests (lists and detail forms).

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKt022`

- Title: orderlineBOX - PCKt022
- Actions in the page script: -
- Confirm prompts: -
- Programs it links to: `PCKt022r`
- Screen labels (in page order): Customer Quote Requests

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `storerequestno` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `storemessageno` | hidden |  |  |  |

## Page `PCKt022r`

- Title: orderlineBOX - PCKt022r
- Actions in the page script: `Reject`
- Confirm prompts: Reject - Are You Sure?
- Programs it links to: `PCKt001`, `PCKt022r`
- Screen labels (in page order): Address | Customer Quote Requests - Detail | Account | Name | Message | Requested On | Tel No | Email | Style | Board Grade | Dimensions | Colour 1 | Colour 2 | Colour 3 | Closure | Reference | Quantities | Rejection Reply | Request No

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `custadd1` | text | 35 | Y |  |
| `custadd2` | text | 35 | Y |  |
| `custadd3` | text | 35 | Y |  |
| `custadd4` | text | 35 | Y |  |
| `custpcode` | text | 8 | Y |  |
| `updated` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `returnerror` | hidden |  |  |  |
| `notes` | textarea |  |  |  |
| `custledger` | text | 2 | Y |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `requesteddd` | text | 2 | Y |  |
| `requestedmm` | text | 2 | Y |  |
| `requestedyy` | text | 2 | Y |  |
| `custtelno` | text | 35 | Y |  |
| `custemail` | text | 35 | Y |  |
| `reply` | textarea |  |  |  |
| `styleno` | text | 4 | Y |  |
| `boardgrade` | text | 20 | Y |  |
| `dimensions` | text | 20 | Y |  |
| `colour1` | text | 20 | Y |  |
| `colour2` | text | 20 | Y |  |
| `colour3` | text | 20 | Y |  |
| `closure` | text | 20 | Y |  |
| `custref` | text | 25 | Y |  |
| `qty1` | text | 7 | Y |  |
| `qty2` | text | 7 | Y |  |
| `qty3` | text | 7 | Y |  |
| `qty4` | text | 7 | Y |  |
| `qty5` | text | 7 | Y |  |
| `qty6` | text | 7 | Y |  |
| `requestno` | text | 8 | Y |  |
| `requestedhrs` | text | 2 | Y |  |
| `requestedmins` | text | 2 | Y |  |
| `requestedsecs` | text | 2 | Y |  |
| `printed` | hidden |  |  |  |

Buttons: `deletebutton`, `backbutton`, `updatebutton`

## Page `PCKt023`

- Title: orderlineBOX - PCKt022
- Actions in the page script: -
- Confirm prompts: -
- Programs it links to: `PCKt023`, `PCKt023r`
- Screen labels (in page order): Customer Order Requests

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `storerequestno` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `storepart` | hidden |  |  |  |

## Page `PCKt023r`

- Title: orderlineBOX - PCKt023r
- Actions in the page script: `Reject`
- Confirm prompts: Reject - Are You Sure?
- Programs it links to: `PCKt001`, `PCKt014`, `PCKt023`, `PCKt023r`
- Screen labels (in page order): Address | Customer Order Requests - Detail | Account | Name | Message | Requested On | Tel No | Email | Product | Customer Order | Description | Order Qty | Price | Reference | Rejection Reply | Request No | Required Date

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `custadd1` | text | 35 | Y |  |
| `custadd2` | text | 35 | Y |  |
| `custadd3` | text | 35 | Y |  |
| `custadd4` | text | 35 | Y |  |
| `custpcode` | text | 8 | Y |  |
| `updated` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `returnerror` | hidden |  |  |  |
| `notes` | textarea |  |  |  |
| `custledger` | text | 2 | Y |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `requesteddd` | text | 2 | Y |  |
| `requestedmm` | text | 2 | Y |  |
| `requestedyy` | text | 2 | Y |  |
| `custtelno` | text | 35 | Y |  |
| `custemail` | text | 35 | Y |  |
| `reply` | textarea |  |  |  |
| `product` | text | 20 | Y |  |
| `custorder` | text | 20 | Y |  |
| `desc` | text | 20 | Y |  |
| `custref` | text | 25 | Y |  |
| `requestno` | text | 8 | Y |  |
| `requestedhrs` | text | 2 | Y |  |
| `requestedmins` | text | 2 | Y |  |
| `requestedsecs` | text | 2 | Y |  |
| `qty` | text | 8 | Y |  |
| `price` | text | 9 | Y |  |
| `priceper` | text | 8 | Y |  |
| `duedd` | text | 2 | Y |  |
| `duemm` | text | 2 | Y |  |
| `dueyy` | text | 2 | Y |  |
| `stockedorder` | hidden |  |  |  |

Buttons: `deletebutton`, `backbutton`, `updatebutton`

