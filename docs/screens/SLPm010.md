# SLPm010

Customer details, contacts list and contact, delivery addresses list and address, Sage-style customer view and sales diary.

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `SLPm010`

- Title: Maintain Customer Accounts - SLPm010
- Actions in the page script: `Delete`, `New`, `SearchArea`, `SearchCurr`, `SearchCust`, `SearchMkt`, `Update`, `ValidateAREA`, `ValidateCarriage`, `ValidateClass`, `ValidateCustCode`, `ValidateCustLed`, `ValidateMKT`, `ValidateREP`, `ValidateSalescoord`, `ValidateZone`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKSERcustomer`, `PCKSERtdzones`, `PCKe004`, `PCKe006`, `PCKm008e`, `PCKm008x`, `PCKm015`, `PCKmap`, `PCKt001r`, `SERdbareas`, `SERdbclass`, `SERdbcust`, `SERdbmkts`, `SERdbreps`, `SERdecarr`, `SERdocurr`, `SLPm010a`, `SLPm010b`, `SLPm010p`, `SLPm011`, `SOPm008a`
- Screen labels (in page order): Maintain Customer Accounts | Account Code | Address | Account Name | Email Address | Telephone Number | Fax Number | Email Invoices? | Rep Code | Area Code | Sales Coordinator | Market Code | Due Date Code | Credit Limit | Credit Status | Clearing Periods | Customer Vat Number | Home/Export | Vat Code | Overdue Letters? | Statements? | Apply Delivery Charge? | Currency Code | Country Code | Classification Type | Cash Account | Delivery Code | Delivery Instrutions | Delivery Zone | FSC Compliance Required? | Inactive? | Alternate Code

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `homeexp` | select |  |  | Home; Export |
| `custledger` | text | 2 |  |  |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `custcode` | text | 10 |  |  |
| `areacode` | text | 6 |  |  |
| `repscode` | text | 2 |  |  |
| `currcode` | text | 3 |  |  |
| `checkdate` | hidden |  |  |  |
| `whichfield` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `itemflag` | hidden |  |  |  |
| `partflag` | hidden |  |  |  |
| `custname` | text | 35 |  |  |
| `phone` | text | 20 |  |  |
| `fax` | text | 19 |  |  |
| `email` | text | 50 |  |  |
| `vat` | select |  |  | 1 - 5.00%; 2 - 7.00%; 3 - 13.00%; 4 - 0.00%; 5 - 0.00% |
| `searchtype` | hidden |  |  |  |
| `countrycode` | text | 2 |  |  |
| `custadd1` | text | 35 |  |  |
| `custadd2` | text | 35 |  |  |
| `custadd3` | text | 35 |  |  |
| `custadd4` | text | 35 |  |  |
| `custpcode` | text | 8 |  |  |
| `duecode` | text | 1 |  |  |
| `duedate` | text | 4 |  |  |
| `asnflag` | hidden |  |  |  |
| `custvatno` | text | 15 |  |  |
| `crstatus` | select |  |  | 0-Account Clear; 1-Refer Listed; 2-Credit Limit Exceeded; 5-Pro Forma; 8-New/Closed Account; 9-On Stop |
| `odreq` | select |  |  | Yes; No |
| `statereq` | select |  |  | Yes; No |
| `storekey` | hidden |  |  |  |
| `clearingperiods` | text | 2 |  |  |
| `convertprospect` | hidden |  |  |  |
| `convcode` | hidden |  |  |  |
| `areadesc` | text | 30 | Y |  |
| `repsdesc` | text | 30 | Y |  |
| `mktdesc` | text | 30 | Y |  |
| `emailinvoiceflag` | checkbox |  |  |  |
| `applydel` | checkbox |  |  |  |
| `salescoordcode` | text | 2 |  |  |
| `salescoorddesc` | text | 30 | Y |  |
| `newbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `notesbuttonlit` | hidden |  |  |  |
| `termsbuttonlit` | hidden |  |  |  |
| `contactsbuttonlit` | hidden |  |  |  |
| `additionalbuttonlit` | hidden |  |  |  |
| `classcode` | text | 2 |  |  |
| `classdesc` | text | 30 | Y |  |
| `yeslit` | hidden |  |  |  |
| `nolit` | hidden |  |  |  |
| `creditstat0lit` | hidden |  |  |  |
| `creditstat1lit` | hidden |  |  |  |
| `creditstat2lit` | hidden |  |  |  |
| `creditstat5lit` | hidden |  |  |  |
| `creditstat8lit` | hidden |  |  |  |
| `creditstat9lit` | hidden |  |  |  |
| `homeexplit1` | hidden |  |  |  |
| `homeexplit2` | hidden |  |  |  |
| `vatlit1` | hidden |  |  |  |
| `vatlit2` | hidden |  |  |  |
| `vatlit3` | hidden |  |  |  |
| `vatlit4` | hidden |  |  |  |
| `vatlit5` | hidden |  |  |  |
| `restrictionsinuse` | hidden |  |  |  |
| `accessbuttonlit` | hidden |  |  |  |
| `res1` | hidden |  |  |  |
| `res2` | hidden |  |  |  |
| `res3` | hidden |  |  |  |
| `res4` | hidden |  |  |  |
| `res5` | hidden |  |  |  |
| `sage1000erp` | hidden |  |  |  |
| `cashaccount` | checkbox |  |  |  |
| `delivcode` | text | 1 |  |  |
| `delivcodedesc` | text | 30 | Y |  |
| `delins` | text | 70 |  |  |
| `mktgrp` | text | 2 |  |  |
| `mkt` | text | 1 |  |  |
| `crlimit` | text | 16 |  |  |
| `transportinuse` | hidden |  |  |  |
| `zone` | text | 4 |  |  |
| `zonedesc` | text | 40 | Y |  |
| `ourpcode` | hidden |  |  |  |
| `portalbuttonlit` | hidden |  |  |  |
| `portalinuse` | hidden |  |  |  |
| `olbox` | hidden |  |  |  |
| `requiresfsc` | checkbox |  |  |  |
| `fscinuse` | hidden |  |  |  |
| `setinactive` | checkbox |  |  |  |
| `eprinuse` | hidden |  |  |  |
| `eprbuttonlit` | hidden |  |  |  |
| `altcode` | text | 20 |  |  |

Buttons: `newbutton`, `termsbutton`, `notesbutton`, `contactsbutton`, `additionalbutton`, `updatebutton`, `deletebutton`, `accessbutton`, `portalbutton`, `addressesbutton`, `specsbutton`, `productsbutton`, `eprbutton`, `ordersbutton`

## Page `SLPm011`

- Title: Contacts List - SLPm011
- Actions in the page script: `Next`, `NextCust`, `Prev`, `PrevCust`, `SearchCust`, `ValidateCode`, `ValidateLed`
- Confirm prompts: -
- Programs it links to: `SERdbcust`, `SLPm011`, `SLPm011a`
- Screen labels (in page order): Contact Name | Telephone Number | Email Address | api.tester@example.com | Contacts | Customer

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `custname` | text | 35 | Y |  |
| `firstkey` | hidden |  |  |  |
| `lastkey` | hidden |  |  |  |
| `morerecs` | hidden |  |  |  |
| `prevrecs` | hidden |  |  |  |
| `custledger` | text | 2 | Y |  |
| `custcode` | text | 10 | Y |  |
| `whichfield` | hidden |  |  |  |
| `errormesg` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `norecs` | select |  |  | 10 |
| `searchfield` | hidden |  |  |  |
| `displaytype` | hidden |  |  |  |
| `convcode` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `newbuttonlit` | hidden |  |  |  |

Repeated (table) columns: `contactname` (text x2), `cckey` (hidden x2), `sub` (hidden x2)

Buttons: `backbutton`, `newbutton`

## Page `SLPm011a`

- Title: Maintain Contact
- Actions in the page script: `Delete`, `Update`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `SLPm011a`
- Screen labels (in page order): Customer | Surname | Forename | Salutation | Job Title | Telephone No | Mobile No | Fax No | Email Address | Contacts Code | Notes | Exclude From Mailshots? | Maintain Contact | Position

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `custledger` | text | 2 | Y |  |
| `custcode` | text | 10 | Y |  |
| `errormesg` | hidden |  |  |  |
| `cckey` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `surname` | text | 20 |  |  |
| `forename` | text | 20 |  |  |
| `salutation` | text | 6 |  |  |
| `jobtitle` | text | 15 |  |  |
| `telno` | text | 20 |  |  |
| `fax` | text | 20 |  |  |
| `email` | text | 50 |  |  |
| `mobile` | text | 20 |  |  |
| `contactscode` | text | 6 |  |  |
| `notes` | textarea |  |  |  |
| `screenmsg` | text | 11 |  |  |
| `updated` | hidden |  |  |  |
| `convcode` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `excludefrommail` | checkbox |  |  |  |
| `contacttype` | hidden |  |  |  |
| `jobposition` | text | 30 |  |  |

Buttons: `updatebutton`, `deletebutton`, `backbutton`

## Page `PCKm015`

- Title: orderlineBOX - PCKm015
- Actions in the page script: `ValidateCustCode`
- Confirm prompts: -
- Programs it links to: `PCKSERcustomer`, `PCKm015`, `PCKm015a`
- Screen labels (in page order): Number | Name | Address | Post Code | Default | Trade Delivery | Maintain Customer Delivery Addresses | Customer

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `showtable` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `custcode` | text | 10 |  |  |
| `searchflag` | hidden |  |  |  |
| `custledger` | hidden |  |  |  |
| `storedelseq` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `convcode` | hidden |  |  |  |
| `newbuttonlit` | hidden |  |  |  |

Repeated (table) columns: `delseq` (text x2), `delname` (text x2), `deladd1` (text x2), `delpcode` (text x2), `sub` (hidden x2)

Buttons: `newbutton`

## Page `PCKm015a`

- Title: Maintain Delivery Addresses - PCKm015a
- Actions in the page script: `Delete`, `Refresh`, `Search`, `Update`, `ValidateDelseq`, `ValidateZone`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKSERtdzones`, `PCKm015a`, `PCKmap`
- Screen labels (in page order): Maintain Customer Delivery Address | Customer | Address | Sequence Number | Delivery Address | Trade Delivery | Telephone Number | Default Address | Delivery Zone | Access Restrictions | Short Name | Delivery Name | Post Code

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `updatetype` | hidden |  |  |  |
| `storeseq` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `custaddress` | textarea |  | Y |  |
| `delseq` | text | 4 |  |  |
| `deltelno` | text | 20 |  |  |
| `deltrade` | checkbox |  |  |  |
| `updated` | hidden |  |  |  |
| `errormesg` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `delname` | text | 35 |  |  |
| `deladd1` | text | 35 |  |  |
| `deladd2` | text | 35 |  |  |
| `deladd3` | text | 35 |  |  |
| `deladd4` | text | 35 |  |  |
| `delpcode` | text | 8 |  |  |
| `defaultaddress` | checkbox |  |  |  |
| `progtype` | hidden |  |  |  |
| `convcode` | hidden |  |  |  |
| `custledger` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `zone` | text | 4 |  |  |
| `zonedesc` | text | 40 | Y |  |
| `transportinuse` | hidden |  |  |  |
| `ourpcode` | hidden |  |  |  |
| `fortyft` | checkbox |  |  |  |
| `short` | checkbox |  |  |  |
| `taillift` | checkbox |  |  |  |
| `truck` | checkbox |  |  |  |
| `bookings` | checkbox |  |  |  |
| `restrictionsinuse` | hidden |  |  |  |
| `res2lit` | text | 30 |  |  |
| `res3lit` | text | 30 |  |  |
| `res4lit` | text | 30 |  |  |
| `res5lit` | text | 30 |  |  |
| `shortname` | text | 12 |  |  |
| `res1lit` | text | 30 |  |  |
| `countrycode` | text | 2 |  |  |
| `sage1000erp` | hidden |  |  |  |
| `deladd5` | text | 35 |  |  |
| `deladd6` | text | 35 |  |  |

Buttons: `backbutton`, `updatebutton`, `deletebutton`

## Page `PCKm008`

- Title: orderlineBOX - PCKm008
- Actions in the page script: `Convert`, `Update`, `ValidateAREA`, `ValidateCarriage`, `ValidateCustCode`, `ValidateLapsed`, `ValidateREP`, `ValidateSalescoord`, `ValidateSector`, `ValidateSource`, `ValidateZone`
- Confirm prompts: Upload Customer To XERO - Are You Sure?
- Programs it links to: `PCKSERcustomer`, `PCKSERdblapsed`, `PCKSERdbsector`, `PCKSERdbsource`, `PCKSERtdzones`, `PCKe004`, `PCKe006`, `PCKe018`, `PCKm008`, `PCKm008d`, `PCKm008e`, `PCKm008x`, `PCKm015`, `PCKmap`, `PCKt001r`, `SERdbareas`, `SERdbreps`, `SERdecarr`, `SLPm010b`, `SLPm010p`, `SLPm011`, `SOPm008a`
- Screen labels (in page order): Customer Accounts Details | Account Code | Home/Export | Area Code | Rep. Code | Vat Code | Address | Telephone Number | Fax Number | Email Address | Credit Limit | Payment Days | VAT Reg No. | Account Name | Account Clear | Email Invoices? | Credit Status | Apply Delivery Charge | Sales Coordinator | Cash Account | Delivery Code | Consignment Account? | Delivery Instrcutions | Delivery Zone | Post Code | Country Code | Lapsed Reason | Sector | Enquiry Source | Classification | Requires FSC Compliance? | Blank Pallet Label? | Analyse OTIF? | GS1 Account? | Barcoded Desp Note?

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `homeexp` | select |  |  | H; E |
| `screenmsg` | text | 11 |  |  |
| `errormesg` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `custcode` | text | 10 |  |  |
| `areacode` | text | 6 |  |  |
| `repscode` | text | 2 |  |  |
| `currcode` | text | 3 | Y |  |
| `focusfield` | hidden |  |  |  |
| `custname` | text | 35 | Y |  |
| `phone` | text | 20 | Y |  |
| `fax` | text | 19 | Y |  |
| `email` | text | 50 | Y |  |
| `vat` | select |  |  | 1; 2; 3; 4; 5 |
| `crlimit` | text | 16 | Y |  |
| `searchtype` | hidden |  |  |  |
| `currcodetxt` | text | 19 | Y |  |
| `countrycode` | text | 2 | Y |  |
| `custadd1` | text | 35 | Y |  |
| `custadd2` | text | 35 | Y |  |
| `custadd3` | text | 35 | Y |  |
| `custadd4` | text | 35 | Y |  |
| `custpcode` | text | 8 | Y |  |
| `duedate` | text | 4 | Y |  |
| `custvatreg` | text | 30 | Y |  |
| `custledger` | hidden |  |  |  |
| `convcode` | hidden |  |  |  |
| `areadesc` | text | 30 | Y |  |
| `repsdesc` | text | 30 | Y |  |
| `emailinvoiceflag` | checkbox |  |  |  |
| `updatetype` | hidden |  |  |  |
| `applydel` | checkbox |  |  |  |
| `salescoordcode` | text | 2 |  |  |
| `salescoorddesc` | text | 30 | Y |  |
| `res1` | hidden |  |  |  |
| `res2` | hidden |  |  |  |
| `res3` | hidden |  |  |  |
| `res5` | hidden |  |  |  |
| `restrictionsinuse` | hidden |  |  |  |
| `res4` | hidden |  |  |  |
| `cashaccount` | checkbox |  |  |  |
| `sage1000erp` | hidden |  |  |  |
| `delivcode` | text | 1 |  |  |
| `delivcodedesc` | text | 30 | Y |  |
| `consignacct` | checkbox |  |  |  |
| `delins` | text | 70 |  |  |
| `zone` | text | 4 |  |  |
| `transportinuse` | hidden |  |  |  |
| `zonedesc` | text | 40 | Y |  |
| `ourpcode` | hidden |  |  |  |
| `portalinuse` | hidden |  |  |  |
| `xerostatus` | select |  |  | Account Clear; On Stop; Proforma |
| `xero` | hidden |  |  |  |
| `custadd5` | text | 35 | Y |  |
| `custadd6` | text | 35 | Y |  |
| `sector` | text | 3 |  |  |
| `enquirysource` | text | 3 |  |  |
| `sectordesc` | text | 40 | Y |  |
| `sourcedesc` | text | 40 | Y |  |
| `lapsed` | text | 3 |  |  |
| `lapseddesc` | text | 40 | Y |  |
| `usesage50rep` | hidden |  |  |  |
| `classcode` | text | 3 | Y |  |
| `classdesc` | text | 40 | Y |  |
| `requiresfsc` | checkbox |  |  |  |
| `fscinuse` | hidden |  |  |  |
| `blanklabel` | checkbox |  |  |  |
| `diarybuttonlit` | hidden |  |  |  |
| `allowconvert` | hidden |  |  |  |
| `otif` | checkbox |  |  |  |
| `gs1account` | checkbox |  |  |  |
| `gs1inuse` | hidden |  |  |  |
| `barcodeddesp` | checkbox |  |  |  |
| `eprinuse` | hidden |  |  |  |

Buttons: `updatebutton`, `contactsbutton`, `notesbutton`, `accessbutton`, `portalbutton`, `ordersbutton`, `specsbutton`, `addressesbutton`, `despbutton`, `termsbutton`, `productsbutton`, `diarybutton`, `convertbutton`, `eprbutton`

## Page `PCKm008d`

- Title: orderlineBOX - PCKe011a
- Actions in the page script: `Update`, `ValidateLasped`, `ValidateOutcome`
- Confirm prompts: -
- Programs it links to: `PCKSERdblapsed`, `PCKSERdboutcome`, `PCKm008d`, `PCKm038`
- Screen labels (in page order): Address | Customer Sales Diary | Account | Name | Diary Details | Lapsed Reason | Last Contact Date | Last Quote Date | Last Order Date | Contacted By | Tel No | Email | Follow Up Date | Outcome | Next Contact Date | No Further Contact?

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `updatetype` | hidden |  |  |  |
| `custcode` | text | 10 | Y |  |
| `screenmsg` | text | 11 |  |  |
| `custadd1` | text | 35 | Y |  |
| `custadd2` | text | 35 | Y |  |
| `custadd3` | text | 35 | Y |  |
| `custadd4` | text | 35 | Y |  |
| `custpcode` | text | 8 | Y |  |
| `updated` | hidden |  |  |  |
| `custname` | text | 35 |  |  |
| `returnerror` | hidden |  |  |  |
| `custledger` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `backbuttonlit` | hidden |  |  |  |
| `lastcontactdd` | text | 2 |  |  |
| `lastcontactmm` | text | 2 |  |  |
| `lastcontactyy` | text | 2 |  |  |
| `checkdate` | hidden |  |  |  |
| `datetype` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `lastquotedd` | text | 2 | Y |  |
| `lastquotemm` | text | 2 | Y |  |
| `lastquoteyy` | text | 2 | Y |  |
| `lastorderdd` | text | 2 | Y |  |
| `lastordermm` | text | 2 | Y |  |
| `lastorderyy` | text | 2 | Y |  |
| `contactedbyname` | text | 30 |  |  |
| `lapsed` | text | 2 |  |  |
| `lapseddesc` | text | 40 |  |  |
| `searchflag` | hidden |  |  |  |
| `calledprog` | hidden |  |  |  |
| `convcode` | hidden |  |  |  |
| `custtelno` | text | 35 | Y |  |
| `custemail` | text | 35 | Y |  |
| `usadate` | hidden |  |  |  |
| `followupdd` | text | 2 | Y |  |
| `followupmm` | text | 2 | Y |  |
| `followupyy` | text | 2 | Y |  |
| `nextcontactdd` | text | 2 |  |  |
| `nextcontactmm` | text | 2 |  |  |
| `nextcontactyy` | text | 2 |  |  |
| `nofurthercontact` | checkbox |  |  |  |
| `outcomedesc` | text | 40 |  |  |
| `outcome` | text | 2 |  |  |

Buttons: `backbutton`, `updatebutton`, `contactsbutton`

