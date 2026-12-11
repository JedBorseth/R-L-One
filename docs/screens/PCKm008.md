# PCKm008: Sage Customer Details (incl. Upload Customer To XERO)

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: `orderlineBOX - PCKm008`
- Actions in the screen's JavaScript: `Convert`, `Update`, `ValidateAREA`, `ValidateCarriage`, `ValidateCustCode`, `ValidateLapsed`, `ValidateREP`, `ValidateSalescoord`, `ValidateSector`, `ValidateSource`, `ValidateZone`
- Confirm prompts: 'Upload Customer To XERO - Are You Sure?'
- Buttons: Del Adds, Sales DIary, Stk Prods
- Programs it links to: `PCKSERcustomer.exe`, `PCKSERdblapsed.exe`, `PCKSERdbsector.exe`, `PCKSERdbsource.exe`, `PCKSERtdzones.exe`, `PCKe004.exe`, `PCKe006.exe`, `PCKe018.exe`, `PCKm008d.exe`, `PCKm008e.exe`, `PCKm008x.exe`, `PCKm015.exe`, `PCKmap.exe`, `PCKt001r.exe`, `SERdbareas.exe`, `SERdbreps.exe`, `SERdecarr.exe`, `SLPm010b.exe`, `SLPm010p.exe`, `SLPm011.exe`, `SOPm008a.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `homeexp` | select |  | H=H, E=E |
| `updatebutton` | button |  |  |
| `screenmsg` | text |  |  |
| `custcode` | text |  |  |
| `areacode` | text |  |  |
| `repscode` | text |  |  |
| `currcode` | text |  |  |
| `custname` | text |  |  |
| `phone` | text |  |  |
| `fax` | text |  |  |
| `email` | text |  |  |
| `vat` | select |  | 1=1, 2=2, 3=3, 4=4, 5=5 |
| `crlimit` | text |  |  |
| `currcodetxt` | text |  |  |
| `countrycode` | text |  |  |
| `custadd1` | text |  |  |
| `custadd2` | text |  |  |
| `custadd3` | text |  |  |
| `custadd4` | text |  |  |
| `custpcode` | text |  |  |
| `duedate` | text |  |  |
| `custvatreg` | text |  |  |
| `areadesc` | text |  |  |
| `repsdesc` | text |  |  |
| `emailinvoiceflag` | checkbox |  |  |
| `contactsbutton` | button |  |  |
| `applydel` | checkbox |  |  |
| `notesbutton` | button |  |  |
| `salescoordcode` | text |  |  |
| `salescoorddesc` | text |  |  |
| `accessbutton` | button |  |  |
| `cashaccount` | checkbox |  |  |
| `delivcode` | text |  |  |
| `delivcodedesc` | text |  |  |
| `consignacct` | checkbox |  |  |
| `delins` | text |  |  |
| `zone` | text |  |  |
| `zonedesc` | text |  |  |
| `portalbutton` | button |  |  |
| `ordersbutton` | button |  |  |
| `specsbutton` | button |  |  |
| `addressesbutton` | button |  |  |
| `despbutton` | button |  |  |
| `xerostatus` | select |  | 0=Account Clear, 9=On Stop, 5=Proforma |
| `custadd5` | text |  |  |
| `custadd6` | text |  |  |
| `termsbutton` | button |  |  |
| `sector` | text |  |  |
| `enquirysource` | text |  |  |
| `sectordesc` | text |  |  |
| `sourcedesc` | text |  |  |
| `lapsed` | text |  |  |
| `lapseddesc` | text |  |  |
| `classcode` | text |  |  |
| `classdesc` | text |  |  |
| `requiresfsc` | checkbox |  |  |
| `blanklabel` | checkbox |  |  |
| `productsbutton` | button |  |  |
| `diarybutton` | button |  |  |
| `convertbutton` | button |  |  |
| `otif` | checkbox |  |  |
| `gs1account` | checkbox |  |  |
| `barcodeddesp` | checkbox |  |  |
| `eprbutton` | button |  |  |

## Hidden inputs (state and flags)

`errormesg`, `searchflag`, `focusfield`, `searchtype`, `custledger`, `convcode`, `updatetype`, `res1`, `res2`, `res3`, `res5`, `restrictionsinuse`, `res4`, `sage1000erp`, `transportinuse`, `ourpcode`, `portalinuse`, `xero`, `usesage50rep`, `fscinuse`, `diarybuttonlit`, `allowconvert`, `gs1inuse`, `eprinuse`

## Screen labels (visible text, truncated)

orderlineBOX - PCKm008 H E Customer Accounts Details Account Code Home/Export Area Code Rep. Code Vat Code Address Telephone Number Fax Number Email Address 1 2 3 4 5 Credit Limit Payment Days VAT Reg No. Account Name Email Invoices? Credit Status Apply Delivery Charge Sales Coordinator Cash Account Delivery Code Consignment Account? Delivery Instrcutions Delivery Zone Account Clear On Stop Proforma Post Code Country Code Lapsed Reason Sector Enquiry Source Classification Requires FSC Compliance? Blank Pallet Label? Analyse OTIF? GS1 Account? Barcoded Desp Note?
