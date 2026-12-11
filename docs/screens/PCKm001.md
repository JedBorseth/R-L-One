# PCKm001

Material (board grade) prices per supplier with 10 area price breaks, and the liner/medium costing screen PCKm001a.

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKm001_ECT32B_SHE`

- Title: orderlineBOX - PCKm001
- Actions in the page script: `Delete`, `PriceBy`, `Update`, `ValidateMaterial`, `ValidateSuppcode`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKSERsupplier`, `PCKSERuqmatp`, `PCKm001a`, `SERdocurr`
- Screen labels (in page order): To | Transport Cost | Currency | Type | Material Grade | Supplier | Description | Flute | lbs/1000ft² | Maintain Material Prices | ft² Range | Price/1000ft² | Contract Prices | Portal Selectable? | Supplier Ref | FSC Compliance?

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `material` | text | 20 |  |  |
| `screenmsg` | text | 11 |  |  |
| `materialdesc` | text | 30 |  |  |
| `gramspersm` | text | 6 |  |  |
| `updatetype` | hidden |  |  |  |
| `qtyfrom1` | text | 0 | Y |  |
| `focusfield` | hidden |  |  |  |
| `qtyfrom2` | text | 6 | Y |  |
| `qtyfrom3` | text | 6 | Y |  |
| `qtyfrom4` | text | 6 | Y |  |
| `qtyfrom5` | text | 6 | Y |  |
| `qtyfrom6` | text | 6 | Y |  |
| `qtyfrom7` | text | 6 | Y |  |
| `qtyfrom8` | text | 6 | Y |  |
| `qtyto1` | text | 6 | Y |  |
| `qtyto2` | text | 6 | Y |  |
| `qtyto3` | text | 6 | Y |  |
| `qtyto4` | text | 6 | Y |  |
| `qtyto5` | text | 6 | Y |  |
| `qtyto6` | text | 6 | Y |  |
| `qtyto7` | text | 6 | Y |  |
| `qtyto8` | text | 6 | Y |  |
| `price1` | text | 8 |  |  |
| `price2` | text | 8 |  |  |
| `price3` | text | 8 |  |  |
| `price4` | text | 8 |  |  |
| `price5` | text | 8 |  |  |
| `price6` | text | 8 |  |  |
| `price7` | text | 8 |  |  |
| `price8` | text | 8 |  |  |
| `searchflag` | hidden |  |  |  |
| `suppcode` | text | 10 |  |  |
| `suppledger` | hidden |  |  |  |
| `transportcost` | text | 8 |  |  |
| `currcode` | text | 3 |  |  |
| `currencyinuse` | hidden |  |  |  |
| `flute` | text | 2 |  |  |
| `boardmaker` | hidden |  |  |  |
| `boardtype` | select |  |  | Single Wall; Double Wall; Triple Wall; Other |
| `cloneflag` | hidden |  |  |  |
| `tosuppledger` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `costbuttonlit` | hidden |  |  |  |
| `contractprices` | checkbox |  |  |  |
| `showcontractprices` | hidden |  |  |  |
| `allowpricebyqty` | hidden |  |  |  |
| `pricebyqty` | hidden |  |  |  |
| `portalselectable` | checkbox |  |  |  |
| `portalinuse` | hidden |  |  |  |
| `supplierref` | text | 20 |  |  |
| `fsccompliance` | checkbox |  |  |  |
| `fsccategory` | select |  |  | FSC MIX 70%; FSC MIX CREDIT; FSC RECYCLED CREDIT; FSC RECYCLED 85%; FSC 100%; FSC RECYCLED 100% |
| `fscinuse` | hidden |  |  |  |
| `qtyfrom9` | text | 6 | Y |  |
| `qtyto9` | text | 6 | Y |  |
| `price9` | text | 8 |  |  |
| `qtyfrom10` | text | 6 | Y |  |
| `qtyto10` | text | 6 | Y |  |
| `price10` | text | 8 |  |  |

Buttons: `deletebutton`, `updatebutton`, `costbutton`

## Page `PCKm001a_ECT32B`

- Title: orderlineBOX - PCKm001a
- Actions in the page script: `Delete`, `Update`, `ValidateFlute1`, `ValidateFlute2`, `ValidateFlute3`, `ValidateLiner1`, `ValidateLiner2`, `ValidateLiner3`, `ValidateLiner4`, `ValidateMedium1`, `ValidateMedium2`, `ValidateMedium3`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKSERboardcomps`, `PCKm001a`, `PCKm001aa`
- Screen labels (in page order): Maintain Standard Board Costs | Material Grade | Board Components | Process Route | Liner 1 | Liner 2 | Liner 3 | Liner 4 | Flute/Medium | Price/m² | m² | Req'd

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `material` | text | 20 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `materialdesc` | text | 30 | Y |  |
| `updatetype` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `liner1` | text | 20 |  |  |
| `suppledger` | hidden |  |  |  |
| `currencyinuse` | hidden |  |  |  |
| `boardmaker` | hidden |  |  |  |
| `liner2` | text | 20 |  |  |
| `liner3` | text | 20 |  |  |
| `liner4` | text | 20 |  |  |
| `medium1` | text | 20 |  |  |
| `medium2` | text | 20 |  |  |
| `medium3` | text | 20 |  |  |
| `liner1desc` | text | 40 | Y |  |
| `medium1desc` | text | 40 | Y |  |
| `liner2desc` | text | 40 | Y |  |
| `medium2desc` | text | 40 | Y |  |
| `liner3desc` | text | 40 | Y |  |
| `medium3desc` | text | 40 | Y |  |
| `liner4desc` | text | 40 | Y |  |
| `liner1price` | text | 7 | Y |  |
| `liner2price` | text | 7 | Y |  |
| `liner3price` | text | 7 | Y |  |
| `liner4price` | text | 7 | Y |  |
| `medium1price` | text | 7 | Y |  |
| `medium2price` | text | 7 | Y |  |
| `medium3price` | text | 7 | Y |  |
| `flute1` | text | 1 |  |  |
| `flute2` | text | 1 |  |  |
| `flute3` | text | 1 |  |  |
| `oneline` | hidden |  |  |  |
| `boardtype` | hidden |  |  |  |
| `suppcode` | hidden |  |  |  |
| `partno` | hidden |  |  |  |
| `liner1sqm` | text | 6 |  |  |
| `medium1sqm` | text | 6 |  |  |
| `liner2sqm` | text | 6 |  |  |
| `medium2sqm` | text | 6 |  |  |
| `liner3sqm` | text | 6 |  |  |
| `medium3sqm` | text | 6 |  |  |
| `liner4sqm` | text | 6 |  |  |

Buttons: `updatebutton`, `deletebutton`, `headerbutton`, `addbutton`

