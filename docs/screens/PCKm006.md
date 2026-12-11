# PCKm006

Prospect details.

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKm006`

- Title: orderlineBOX - PCKm006
- Actions in the page script: `Convert`, `Delete`, `New`, `SearchCust`, `Update`, `ValidateAREA`, `ValidateCarriage`, `ValidateCustCode`, `ValidateCustomer`, `ValidateName`, `ValidateREP`, `ValidateSalescoord`, `ValidateSector`, `ValidateSource`, `ValidateZone`
- Confirm prompts: Convert To a Live Customer - Are You Sure? | Delete - Are You Sure?
- Programs it links to: `PCKSERcustomer`, `PCKSERdbsector`, `PCKSERdbsource`, `PCKSERtdzones`, `PCKmap`, `SERdbareas`, `SERdbreps`, `SERdecarr`, `SERdocurr`, `SLPm011`
- Screen labels (in page order): Maintain Prospects | Account Code | Account Name | Address | Contact | Surname | Forename | Salutation | Telephone Number | Fax Number | Email Address | Area Code | Rep Code | New Code | Home/Export | Currency Code | Vat Code | Cash Account | Sales Coordinator | Delivery Zone | Delivery Code | Post Code | Sector | Enquiry Source

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `custcode` | text | 8 |  |  |
| `focusfield` | hidden |  |  |  |
| `custname` | text | 35 |  |  |
| `phone` | text | 20 |  |  |
| `fax` | text | 19 |  |  |
| `email` | text | 50 |  |  |
| `searchtype` | hidden |  |  |  |
| `custadd1` | text | 35 |  |  |
| `custadd2` | text | 35 |  |  |
| `custadd3` | text | 35 |  |  |
| `custadd4` | text | 35 |  |  |
| `custpcode` | text | 8 |  |  |
| `storekey` | hidden |  |  |  |
| `surname` | text | 20 |  |  |
| `forename` | text | 20 |  |  |
| `salutation` | text | 6 |  |  |
| `calledin` | hidden |  |  |  |
| `custledger` | hidden |  |  |  |
| `newcode` | text | 8 |  |  |
| `transferflag` | hidden |  |  |  |
| `areacode` | text | 6 |  |  |
| `repscode` | text | 2 |  |  |
| `areadesc` | text | 30 | Y |  |
| `repsdesc` | text | 30 | Y |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `convertbuttonlit` | hidden |  |  |  |
| `contactsbuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `newbuttonlit` | hidden |  |  |  |
| `homeexp` | select |  |  | Home; Export |
| `currcode` | text | 3 |  |  |
| `vat` | select |  |  | 1 - 5.00%; 2 - 7.00%; 3 - 13.00%; 4 - 0.00%; 5 - 0.00% |
| `homeexplit1` | hidden |  |  |  |
| `homeexplit2` | hidden |  |  |  |
| `vatlit1` | hidden |  |  |  |
| `vatlit2` | hidden |  |  |  |
| `vatlit3` | hidden |  |  |  |
| `vatlit4` | hidden |  |  |  |
| `vatlit5` | hidden |  |  |  |
| `cashaccount` | checkbox |  |  |  |
| `sage1000erp` | hidden |  |  |  |
| `salescoordcode` | text | 2 |  |  |
| `salescoorddesc` | text | 30 | Y |  |
| `zone` | text | 4 |  |  |
| `zonedesc` | text | 40 | Y |  |
| `transportinuse` | hidden |  |  |  |
| `ourpcode` | hidden |  |  |  |
| `delivcode` | text | 1 |  |  |
| `delivcodedesc` | text | 40 | Y |  |
| `selordercompany` | select |  |  |  |
| `multicompanies` | hidden |  |  |  |
| `countrycode` | text | 2 |  |  |
| `custadd5` | text | 35 |  |  |
| `custadd6` | text | 35 |  |  |
| `sector` | text | 3 |  |  |
| `enquirysource` | text | 3 |  |  |
| `sectordesc` | text | 40 | Y |  |
| `sourcedesc` | text | 40 | Y |  |

Buttons: `deletebutton`, `updatebutton`, `convertbutton`, `backbutton`, `newbutton`, `contactsbutton`

