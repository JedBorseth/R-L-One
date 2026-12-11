# PCKt014

Sales order header, order line and extra charges.

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKt014`

- Title: orderlineBOX - PCKt014
- Actions in the page script: `New`, `Print`, `ProForma`, `Refresh`, `Update`, `ValidateCustomer`, `ValidateDelseq`, `ValidateFactory`, `ValidateOrder`
- Confirm prompts: -
- Programs it links to: `PCKSERcustomer`, `PCKSERdescfile`, `PCKm015a`, `PCKt001`, `PCKt014a`, `PCKt014x`, `PCKt023`, `PCKz002`, `SERdedadd`, `SERdeords`
- Screen labels (in page order): Item | Product | Description | Customer Reference | Selling Price | Cost Price | Per | Quantity | Desp'd | Maintain Sales Order | Factory | Order No | Customer | Address | Customer Order | Special Instructions | Order Date | Delivery Address No | Items | Originator | Outstanding Order Value | Proforma Order? | PO Supplier | Account Clear | Credit Limit | Credit Status | Balance

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `screenmsg` | text | 11 |  |  |
| `oneline` | hidden |  |  |  |
| `printid` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `custaddress` | textarea |  | Y |  |
| `orddd` | text | 2 |  |  |
| `ordmm` | text | 2 |  |  |
| `ordyy` | text | 2 |  |  |
| `checkdate` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `storeitem` | hidden |  |  |  |
| `delseq` | text | 4 |  |  |
| `custcode` | text | 10 |  |  |
| `deladdress` | textarea |  | Y |  |
| `custorder` | text | 25 |  |  |
| `convcode` | hidden |  |  |  |
| `autocall` | hidden |  |  |  |
| `salesorder` | text | 8 |  |  |
| `specinst` | textarea |  |  |  |
| `custledger` | hidden |  |  |  |
| `itemflag` | hidden |  |  |  |
| `calledfrom` | hidden |  |  |  |
| `partno` | hidden |  |  |  |
| `multifactories` | hidden |  |  |  |
| `selfactoryname` | text | 30 | Y |  |
| `selfactory` | text | 3 |  |  |
| `itemtype` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `newbuttonlit` | hidden |  |  |  |
| `printbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `extrabuttonlit` | hidden |  |  |  |
| `additembuttonlit` | hidden |  |  |  |
| `nonitembuttonlit` | hidden |  |  |  |
| `newdeladdbuttonlit` | hidden |  |  |  |
| `originator` | text | 30 | Y |  |
| `orderval` | text | 10 |  |  |
| `extracharges` | hidden |  |  |  |
| `proformabuttonlit` | hidden |  |  |  |
| `proformainuse` | hidden |  |  |  |
| `proformaorder` | checkbox |  |  |  |
| `proformaapproved` | hidden |  |  |  |
| `requestno` | hidden |  |  |  |
| `posupplier` | text | 30 | Y |  |
| `storespec` | hidden |  |  |  |
| `showdoc1` | hidden |  |  |  |
| `showdoc2` | hidden |  |  |  |
| `showdoc3` | hidden |  |  |  |
| `crlimit` | text | 12 | Y |  |
| `balance` | text | 12 | Y |  |
| `usadate` | hidden |  |  |  |
| `smtpinuse` | hidden |  |  |  |
| `storeemailadd` | hidden |  |  |  |

Repeated (table) columns: `invitem` (text x2), `invpart` (text x2), `invpartdesc` (text x2), `sub` (hidden x2), `orderkey` (hidden x2), `tabletype` (hidden x2), `specref` (hidden x2), `invcustref` (text x2), `invprice` (text x2), `invcostprice` (text x2), `invpriceper` (text x2), `invqty` (text x2), `invdespqty` (text x2)

Buttons: `additembutton`, `updatebutton`, `printbutton`, `newdeladd`, `newbutton`, `backbutton`, `nonitembutton`, `extrabutton`, `proformabutton`

## Page `PCKt014a`

- Title: orderlineBOX - PCKt014a
- Actions in the page script: `Delete`, `QtySelected`, `Update`, `ValidateAltspecref`, `ValidatePart`, `ValidatePrice`, `ValidateQty`, `ValidateSpecref`, `ValidateUnit`
- Confirm prompts: DELETE Item - Are You Sure? | ORDER PLANNED - AMEND AND DELETE FROM TRIP? | THIS IS NOT LATEST VERSION - USE LATEST INSTEAD?? | Update Customer Special Price?
- Programs it links to: `PCKSERdeords`, `PCKSERuqspec`, `PCKm028a`, `PCKt001dxa`, `PCKt001es`, `PCKt014a`, `SERdexref`, `SERdspart`, `SERdsunits`, `SERuqlocnstock`
- Screen labels (in page order): Desp Date | Quantity | Desp No | Maintain Sales Order Item | Factory | Address | Order No | Customer | Delivery Address No | Order Date | Customer Order | Item | Product | Description | Spec Ref | Despatches | Customer Reference | Due Date | Selling Price | Cost Price | Stock | Despatched | Per | Proforma Uplift % | Routing | Alt Ref | Call Off

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `screenmsg` | text | 11 |  |  |
| `printid` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `custaddress` | textarea |  | Y |  |
| `orddd` | text | 2 | Y |  |
| `ordmm` | text | 2 | Y |  |
| `ordyy` | text | 2 | Y |  |
| `searchflag` | hidden |  |  |  |
| `storeitem` | hidden |  |  |  |
| `delseq` | text | 4 | Y |  |
| `custcode` | text | 10 | Y |  |
| `deladdress` | textarea |  | Y |  |
| `custorder` | text | 25 |  |  |
| `convcode` | hidden |  |  |  |
| `invitem` | text | 3 |  |  |
| `newpart` | hidden |  |  |  |
| `returnerror` | hidden |  |  |  |
| `partdesc` | text | 40 | Y |  |
| `partsuppdesc` | textarea |  | Y |  |
| `baseprice` | text | 10 |  |  |
| `stockunit` | text | 3 |  |  |
| `orderqty` | text | 8 |  |  |
| `priceper` | hidden |  |  |  |
| `salesorder` | text | 8 | Y |  |
| `custledger` | hidden |  |  |  |
| `partno` | text | 20 |  |  |
| `custpart` | text | 20 |  |  |
| `duedd` | text | 2 |  |  |
| `duemm` | text | 2 |  |  |
| `dueyy` | text | 2 |  |  |
| `xrefflag` | hidden |  |  |  |
| `multislots` | hidden |  |  |  |
| `checkdate` | hidden |  |  |  |
| `calledfrom` | hidden |  |  |  |
| `selfactoryname` | text | 30 | Y |  |
| `selfactory` | text | 3 | Y |  |
| `multifactories` | hidden |  |  |  |
| `xrefkey` | hidden |  |  |  |
| `despqty` | text | 8 | Y |  |
| `stockqty` | text | 8 | Y |  |
| `specref` | text | 6 |  |  |
| `costprice` | text | 10 | Y |  |
| `itemtype` | hidden |  |  |  |
| `despatches` | hidden |  |  |  |
| `zerocost` | hidden |  |  |  |
| `headerbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `pricebands` | hidden |  |  |  |
| `orderqtyselect` | select |  |  | 0; 0; 0; 0; 0; 0 |
| `multistocklocns` | hidden |  |  |  |
| `orderslocked` | hidden |  |  |  |
| `proformaorder` | hidden |  |  |  |
| `proformauplift` | text | 2 |  |  |
| `imperial` | hidden |  |  |  |
| `updatexref` | hidden |  |  |  |
| `trip` | text | 7 | Y |  |
| `transportinuse` | hidden |  |  |  |
| `origdd` | hidden |  |  |  |
| `origmm` | hidden |  |  |  |
| `origyy` | hidden |  |  |  |
| `latestpartno` | hidden |  |  |  |
| `requestno` | hidden |  |  |  |
| `routing` | text | 60 | Y |  |
| `usadate` | hidden |  |  |  |
| `altspecref` | text | 20 |  |  |
| `showaltspecref` | hidden |  |  |  |
| `ordertype` | hidden |  |  |  |
| `impdecimal` | hidden |  |  |  |

Buttons: `headerbutton`, `deletebutton`, `updatebutton`

## Page `PCKt014x`

- Title: orderlineBOX - PCKt001ex
- Actions in the page script: `Update`
- Confirm prompts: -
- Programs it links to: `PCKt014x`
- Screen labels (in page order): Maintain Extra Charges | Delete | Description | Value

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `salesorder` | hidden |  |  |  |
| `desc1` | text | 15 |  |  |
| `value1` | text | 10 |  |  |
| `desc2` | text | 15 |  |  |
| `value2` | text | 10 |  |  |
| `desc3` | text | 15 |  |  |
| `value3` | text | 10 |  |  |
| `updated` | hidden |  |  |  |
| `errormesg` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `returnerror` | hidden |  |  |  |
| `storesub` | hidden |  |  |  |
| `tabledesc` | hidden |  |  |  |
| `selectdesc` | hidden |  |  |  |
| `createorder` | hidden |  |  |  |
| `recurring1` | checkbox |  |  |  |
| `recurring2` | checkbox |  |  |  |
| `recurring3` | checkbox |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |

Repeated (table) columns: `subdesc` (hidden x5), `desctable` (text x5)

Buttons: `inputbutton1`, `updatebutton`

