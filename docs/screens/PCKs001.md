# PCKs001

System parameters (costing and sales settings), cost uplift matrix (b), default process route (a).

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKs001`

- Title: orderlineBOX - PCKs001
- Actions in the page script: `Peelsealunit`, `Stitchunit`, `Update`, `ValidateChargeunit1`, `ValidateChargeunit2`, `ValidateChargeunit3`, `ValidateChargeunit4`, `ValidateChargeunit5`, `ValidateDefaultunit`, `ValidateHandholesunit`, `ValidateStrapsunit`, `Validateonecolunit`, `Validatethreecolunit`, `Validatetwocolunit`
- Confirm prompts: -
- Programs it links to: `PCKs001a`, `PCKs001b`, `PCKs001c`, `PCKs001f`, `SERdsunits`
- Screen labels (in page order): Maintain Parameters | Company Name | Next Specification Ref | Manual/Automatic Spec. No's | Standard Markup Percent | Document Format No | Material Price Breakpoints | Additional Charges | Default Selling Unit | Stock System in Use | Scheduling in Use | Call Offs | Pallets in Use | Display Costs Per | Order Outside Quoted Qty? | Die Cut Trim | Board Order Ref Default | Hold Alternate Spec Ref? | Apply Markup To | Individual MC Opn Dates | Suppress Flute Warning? | Flute Prefixes Material? | Credit Checking? | Allow Printed Board Orders? | Multiple Addit Charge Prices? | Non-Corrugated Job Sheets? | Multi Company Ordering? | Allow Bought-In Types? | Board Ordered Uplift % | Auto Minimum Material % | Extended Quote Qtys? | Multi-Factories (C/Cs)? | Generic Board Price Search? | Extended Quote Statuses? | Board Manufacturer | Calculate Divisions | Show Del Add or Sales Class? | Scores Match Board Dims? | Fixed Costs | Round Selling Price to £ | Search Dim Tol (0 no search) | Material Issue | Production Booking | Use Markup as Sales Margin | Manual Sales Order Number | Enter Spec Description | Minimum Job | Restrictions in Use | Delivery Access Restrictions | Link Material To Style? | Div Die Cutter Max Size | Div Die Cutter Max Rows | Quantity Price Breakpoints | Allow Qty Price Breaks | XRef Price Bands | Allow Invoice All On 1st Desp | Pad Board (ideal) Size | Spec Defaults | Bundles Per Pallet (SW/DW) | Labels / Straps Per Pallet | Overhangs / Stretchwrap | Sage 1000 ERP Interface? | Apply Delivery Charge Of | For Stocked Orders < | Default Ink Cost per SQM | Default % Coverage | Multi Stock Locations | Single Wall | Double Wall | Pallet Cost | Material | Stack Qty | Default Pallet Size (mm) | Transport Costs | CRM In Use? | CRM Default Days | CRM Default Task | Combine Board SQM tol (mm) | Lock Printed PO? | Sales Lead Time | Purchase Lead Time | PO Approval? | Sales Invoice Approval? | Pallet Size | PO Progress? | WO Planning/Non Manuf Plan | Lock Spec Machine Details? | Warn Invoice (Ord v Desp) % | Credit Override Password | Auto Update to Sage | Supplier EDI? | PO Invs? | Proforma | In Use? | Acct Status | Approval? | Qty Uplift % | Imperial Measurements | Transport in Use | Next Trip No | Default Pallet Weight | MC Waste Board Uplift? | Pick List Format | Portal In Use? | Portal Menu | Cost Full Stock Board Sheets | Next Request | Next Message | Portal Email | Separate Desp/Invoice Nos | Extended BIP PO Notes | Plan By Spec Not Order? | Barcode Labels? | Show Arrears in Plan By MC? | Show Transport by Day Arrears | Sage Tax Codes (1 & 2) | Compare BIP & Made In? | Show Value Added | Add Chrge No | Straps Charge | Board Special Prices | Maintain Pallets | Allow Deliv Reqs Date Update | Enter Spec Weight | Plan Date Same as Order | Hide Styles From Search | Manual Board Entry | PO Transport in Use | Max Height | Shroud | Handhole Charge | Orders NOT In Use? | Variable MC Rates | Forme Register? | Next Forme Ref | Next Barcode | Confirm PO Due Date | Fix Specs Selling Price | Call Off Default Year | Acknowledge Board | ONE Order No (PO/SO) | Link Board Orders | Lock Spec Route? | First Open Sales Order | Restrict Spec Customer By Sales Coordinator | Show Both Markup Fields | Total Pallets On Receipt | Print Only Draft Despatch | Allow Common Blank? | PO Inv Match Tolerance (£) | Prod Booking % Tolerance | USA Date Format (mmddyy) | Set boxesperblank up until 1st Diecut | FSC | Validate Board Is FSC? | Spec Screen Notes | Next NCR No | Spec Cust Barcode Ref | Create Non Stocked P/Orders | Carbon Factor

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `boardrefdefault` | select |  |  | No Default; Spec Only; Spec/Cust Initials; Spec/Board Order No; Spec/Machine; Sales Order/Cust Initials; Sales Order/Machine; Sales Order/Alt Ref; Sales Order Only; Supplier Ref; Board Order/Cust Initials |
| `minjobtype` | select |  |  | N/A; Value; Margin |
| `applymarginto` | select |  |  | Total Cost; Board Cost |
| `errormesg` | hidden |  |  |  |
| `companyname` | text | 18 |  |  |
| `nextref` | text | 6 |  |  |
| `screenmsg` | text | 11 |  |  |
| `spectype` | select |  |  | M; A; O; X |
| `stdmargin` | text | 5 |  |  |
| `docformatno` | text | 3 |  |  |
| `pricebreak1` | text | 6 |  |  |
| `pricebreak2` | text | 6 |  |  |
| `pricebreak3` | text | 6 |  |  |
| `pricebreak4` | text | 6 |  |  |
| `pricebreak5` | text | 6 |  |  |
| `pricebreak6` | text | 6 |  |  |
| `pricebreak7` | text | 6 |  |  |
| `pricebreak8` | text | 6 |  |  |
| `focusfield` | hidden |  |  |  |
| `chargedesc1` | text | 20 |  |  |
| `chargedesc2` | text | 20 |  |  |
| `chargedesc3` | text | 20 |  |  |
| `chargedesc4` | text | 20 |  |  |
| `chargeunit1` | text | 3 |  |  |
| `stockunit` | hidden |  |  |  |
| `whichunit` | hidden |  |  |  |
| `chargeunit2` | text | 3 |  |  |
| `chargeunit3` | text | 3 |  |  |
| `chargeunit4` | text | 3 |  |  |
| `chargedesc5` | text | 20 |  |  |
| `chargeunit5` | text | 3 |  |  |
| `defaultunit` | text | 3 |  |  |
| `stockused` | checkbox |  |  |  |
| `altspecref` | checkbox |  |  |  |
| `schedulingused` | checkbox |  |  |  |
| `calloffsused` | checkbox |  |  |  |
| `palletsused` | checkbox |  |  |  |
| `displaycost` | select |  |  | Qty LOT; Thousand |
| `quotedqty` | checkbox |  |  |  |
| `dietrim` | text | 5 |  |  |
| `flutewarning` | checkbox |  |  |  |
| `fluteprefix` | checkbox |  |  |  |
| `allowprintedboard` | checkbox |  |  |  |
| `multichargeprices` | checkbox |  |  |  |
| `noncorrugatedjobsheets` | checkbox |  |  |  |
| `multicompany` | checkbox |  |  |  |
| `boughtintypes` | checkbox |  |  |  |
| `boardpc` | text | 2 |  |  |
| `nextbreakwarnpc` | text | 2 |  |  |
| `extendedqtys` | checkbox |  |  |  |
| `multifactories` | checkbox |  |  |  |
| `genericboardprices` | checkbox |  |  |  |
| `extendedstatuses` | checkbox |  |  |  |
| `makeboard` | checkbox |  |  |  |
| `allowdivisions` | checkbox |  |  |  |
| `scoresmatch` | checkbox |  |  |  |
| `fixedcosts` | select |  |  | Fixed Value; Per Piece; Per Hour; Qty Per THO |
| `sellpriceround` | checkbox |  |  |  |
| `searchdimtol` | text | 1 |  |  |
| `matissue` | select |  |  | Manual; Auto - Production; Auto - Production Stock; Auto - Receipt; Auto - Despatch |
| `prodbook` | select |  |  | Manual; Auto - Despatch; Ind Bookings |
| `usemarkupasmargin` | checkbox |  |  |  |
| `manorder` | checkbox |  |  |  |
| `ignorecreditcheck` | select |  |  | Ignore; Warn; Block |
| `specdesc` | checkbox |  |  |  |
| `allowdelspec` | select |  |  | None; Delivery Address; Sales Class; Product Class |
| `minjobamount` | text | 8 |  |  |
| `restrictionsinuse` | checkbox |  |  |  |
| `resdesc1` | text | 30 |  |  |
| `resdesc2` | text | 30 |  |  |
| `resdesc3` | text | 30 |  |  |
| `resdesc4` | text | 30 |  |  |
| `resdesc5` | text | 30 |  |  |
| `stylematlink` | checkbox |  |  |  |
| `diecutdeckle` | text | 9 |  |  |
| `diecutchop` | text | 9 |  |  |
| `diecutrows` | text | 2 |  |  |
| `qtypricebreak1` | text | 6 |  |  |
| `qtypricebreak2` | text | 6 |  |  |
| `qtypricebreak3` | text | 6 |  |  |
| `qtypricebreak4` | text | 6 |  |  |
| `qtypricebreak5` | text | 6 |  |  |
| `qtypricebreak6` | text | 6 |  |  |
| `qtypricebreak7` | text | 6 |  |  |
| `qtypricebreak8` | text | 6 |  |  |
| `allowqtybreaks` | checkbox |  |  |  |
| `pricebands` | checkbox |  |  |  |
| `allowinvoiceall` | checkbox |  |  |  |
| `paddeckle` | text | 4 |  |  |
| `padchop` | text | 4 |  |  |
| `singlebundles` | text | 2 |  |  |
| `doublebundles` | text | 2 |  |  |
| `labelsperpallet` | text | 2 |  |  |
| `strapsperpallet` | text | 2 |  |  |
| `overhang` | checkbox |  |  |  |
| `stretchwrap` | checkbox |  |  |  |
| `sage1000` | checkbox |  |  |  |
| `stockeddelcharge` | text | 6 |  |  |
| `stockedminorderval` | text | 7 |  |  |
| `inkcost` | text | 7 |  |  |
| `inkcoverage` | text | 3 |  |  |
| `multilocs` | checkbox |  |  |  |
| `singlewallcost` | text | 7 |  |  |
| `doublewallcost` | text | 7 |  |  |
| `singlewallqty` | text | 4 |  |  |
| `doublewallqty` | text | 4 |  |  |
| `palletlen` | text | 4 |  |  |
| `palletheight` | text | 4 |  |  |
| `crminuse` | checkbox |  |  |  |
| `crmdefaultdays` | text | 2 |  |  |
| `crmdefaulttask` | text | 2 |  |  |
| `combineboardtol` | text | 5 |  |  |
| `lockorders` | checkbox |  |  |  |
| `salesleadtime` | text | 2 |  |  |
| `purchaseleadtime` | text | 2 |  |  |
| `poapproval` | checkbox |  |  |  |
| `invapproval` | checkbox |  |  |  |
| `palletsize` | select |  |  | Any; 1200 x 1000; 1200 x 800; 1200 x 1200; 1200 x 1500 |
| `palletwid` | text | 4 |  |  |
| `poprogress` | checkbox |  |  |  |
| `planninginuse` | checkbox |  |  |  |
| `lockmachines` | checkbox |  |  |  |
| `invpc` | text | 2 |  |  |
| `overridepassword` | text | 10 |  |  |
| `sageupdate` | select |  |  | N/A; Invoices; Transaction Header; Transaction Lines; XERO; QuickBooks; GLOBAL; CSV Header; XERO CSV |
| `nonmanufplanninginuse` | checkbox |  |  |  |
| `supplieredi` | checkbox |  |  |  |
| `sagepoinvs` | select |  |  | N/A; Transaction Header; Transaction Lines; XERO; QuickBooks; GLOBAL; CSV Header |
| `proformainuse` | checkbox |  |  |  |
| `proformaapproval` | checkbox |  |  |  |
| `proformaupliftpc` | text | 2 |  |  |
| `proformaacctstatus` | text | 1 |  |  |
| `crmproformadays` | text | 2 |  |  |
| `crmproformatask` | text | 2 |  |  |
| `imperialmeasurements` | checkbox |  |  |  |
| `dietrimfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `transportinuse` | checkbox |  |  |  |
| `nexttrip` | text | 7 |  |  |
| `palletweight` | text | 4 |  |  |
| `picklistformat` | text | 2 |  |  |
| `portalinuse` | checkbox |  |  |  |
| `portalmenu` | text | 20 |  |  |
| `fullsheets` | checkbox |  |  |  |
| `portalnextrequest` | text | 8 |  |  |
| `portalnextmessage` | text | 8 |  |  |
| `portalemail` | text | 50 |  |  |
| `separatedespinv` | checkbox |  |  |  |
| `extendedponotes` | checkbox |  |  |  |
| `planbyspec` | checkbox |  |  |  |
| `barcodelabels` | checkbox |  |  |  |
| `planarrears` | checkbox |  |  |  |
| `transportarrears` | checkbox |  |  |  |
| `taxcode1` | text | 3 |  |  |
| `taxcode2` | text | 3 |  |  |
| `comparebipmanuf` | checkbox |  |  |  |
| `showvalueadded` | checkbox |  |  |  |
| `inkchargeno` | text | 1 |  |  |
| `strapsunit` | text | 3 |  |  |
| `strapscharge` | text | 7 |  |  |
| `strapschargeno` | text | 1 |  |  |
| `maintainpallets` | checkbox |  |  |  |
| `allowdateupdate` | checkbox |  |  |  |
| `specweight` | checkbox |  |  |  |
| `planequalorder` | checkbox |  |  |  |
| `hidestyles` | checkbox |  |  |  |
| `divsmanualboard` | checkbox |  |  |  |
| `potransportinuse` | checkbox |  |  |  |
| `maxheight` | text | 4 |  |  |
| `baseshroud` | select |  |  | None; Base; Top; Base&Top |
| `handholescharge` | text | 7 |  |  |
| `handholeschargeno` | text | 1 |  |  |
| `handholesunit` | text | 3 |  |  |
| `ordersnotinuse` | checkbox |  |  |  |
| `boardspecialprice` | select |  |  | No; Yes - Single Price; Yes - Price Breaks |
| `varmcrates` | select |  |  | No; Yes By Flute; Yes By Style |
| `formeregister` | checkbox |  |  |  |
| `nextformeref` | text | 6 |  |  |
| `nextbarcodeno` | text | 7 |  |  |
| `mcwaste` | select |  |  | No; Yes to Process Cost; Yes to Board Cost |
| `confirmpodate` | checkbox |  |  |  |
| `fixspecprice` | checkbox |  |  |  |
| `calloffyear` | text | 2 |  |  |
| `boardackn` | checkbox |  |  |  |
| `oneorderno` | checkbox |  |  |  |
| `linkorders` | checkbox |  |  |  |
| `lockroute` | checkbox |  |  |  |
| `specweighttho` | select |  |  | KGS; Per THO; Grams |
| `speccustbycoord` | checkbox |  |  |  |
| `showbothmarkups` | checkbox |  |  |  |
| `showtotpallets` | checkbox |  |  |  |
| `printonlydraft` | checkbox |  |  |  |
| `commonblank` | checkbox |  |  |  |
| `poinvtolerance` | text | 7 |  |  |
| `prodbooktolerance` | text | 6 |  |  |
| `usadateformat` | checkbox |  |  |  |
| `firstdiecut` | checkbox |  |  |  |
| `fscinuse` | checkbox |  |  |  |
| `validatefscboard` | checkbox |  |  |  |
| `specnotes` | checkbox |  |  |  |
| `nextncrno` | text | 8 |  |  |
| `specbarcoderef` | checkbox |  |  |  |
| `porders` | checkbox |  |  |  |
| `mcopndates` | select |  |  | N/A; 1 Day Per Machine; Calculated |
| `carbonfactor` | text | 11 |  |  |
| `calloffcustorders` | checkbox |  |  |  |
| `costboardforbip` | checkbox |  |  |  |
| `quotebysqmbreak` | checkbox |  |  |  |
| `multimarkupval1` | text | 3 |  |  |
| `multimarkupval2` | text | 3 |  |  |
| `multimarkupval3` | text | 3 |  |  |
| `multimarkupval4` | text | 3 |  |  |
| `multimarkupval5` | text | 3 |  |  |
| `multimarkupval6` | text | 3 |  |  |
| `multimarkup` | select |  |  | N/A; Quantity; SQM |
| `multimarkupval7` | text | 3 |  |  |
| `multimarkupval8` | text | 3 |  |  |
| `bipquotations` | checkbox |  |  |  |
| `defaultcustomer` | text | 10 |  |  |
| `onecolchargeno` | text | 1 |  |  |
| `twocolchargeno` | text | 1 |  |  |
| `threecolchargeno` | text | 1 |  |  |
| `onecolcharge` | text | 7 |  |  |
| `twocolcharge` | text | 7 |  |  |
| `threecolcharge` | text | 7 |  |  |
| `onecolunit` | text | 3 |  |  |
| `twocolunit` | text | 3 |  |  |
| `threecolunit` | text | 3 |  |  |
| `peelsealchargeno` | text | 1 |  |  |
| `peelsealcharge` | text | 7 |  |  |
| `peelsealunit` | text | 3 |  |  |
| `overhanglen` | text | 3 |  |  |
| `overhangwid` | text | 3 |  |  |
| `stitchchargeno` | text | 1 |  |  |
| `stitchcharge` | text | 7 |  |  |
| `stitchunit` | text | 3 |  |  |
| `despmultilocns` | checkbox |  |  |  |
| `specscores` | checkbox |  |  |  |
| `toolingcharge` | text | 7 |  |  |
| `stereocharge` | text | 7 |  |  |
| `custdespcharges` | checkbox |  |  |  |
| `integrationoneinuse` | checkbox |  |  |  |
| `lastpoprice` | checkbox |  |  |  |
| `gs1prefix` | text | 9 |  |  |
| `eprinuse` | checkbox |  |  |  |
| `multiwhsestock` | checkbox |  |  |  |
| `intactintegration` | select |  |  | N/A; Specs; Sales Orders; All |
| `uselabelids` | checkbox |  |  |  |
| `nextlabelid` | text | 8 |  |  |
| `livesalesorder` | text | 6 |  |  |
| `mcutilization` | checkbox |  |  |  |
| `merlinintegration` | select |  |  | N/A; Purchase Orders; All |
| `merlinboardcode` | text | 15 |  |  |
| `pricebreak9` | text | 6 |  |  |
| `pricebreak10` | text | 6 |  |  |
| `impdecformat` | checkbox |  |  |  |

Buttons: `updatebutton`, `processbutton`, `costbutton`, `companiesbutton`, `fscbutton`

## Page `PCKs001b`

- Title: orderlineBOX - PCKs001b
- Actions in the page script: `Update`
- Confirm prompts: -
- Programs it links to: `PCKs001b`
- Screen labels (in page order): Maintain Specification Cost Uplift Parameters | Up to Sheet Size

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `m2head1` | text | 5 |  |  |
| `m2head2` | text | 5 |  |  |
| `m2head3` | text | 5 |  |  |
| `m2head4` | text | 5 |  |  |
| `m2head5` | text | 5 |  |  |
| `m2head6` | text | 5 |  |  |
| `m2head7` | text | 5 |  |  |
| `m2head8` | text | 5 |  |  |
| `m2head9` | text | 5 |  |  |
| `returnerror` | hidden |  |  |  |

Repeated (table) columns: `qtyhead` (text x24), `value1` (text x24), `value2` (text x24), `value3` (text x24), `value4` (text x24), `value5` (text x24), `value6` (text x24), `value7` (text x24), `value8` (text x24), `value9` (text x24)

Buttons: `backbutton`, `updatebutton`

## Page `PCKs001a`

- Title: orderlineBOX - PCKs001a
- Actions in the page script: -
- Confirm prompts: -
- Programs it links to: `PCKm003da`, `PCKs001a`
- Screen labels (in page order): Maintain Default Process Route | Units/Hour | Issue Material | _ | Book To Stock

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `searchfield` | hidden |  |  |  |
| `errormesg` | hidden |  |  |  |
| `focusfield` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `backflushsub` | hidden |  |  |  |
| `oneline` | hidden |  |  |  |
| `selopnseq` | hidden |  |  |  |

Repeated (table) columns: `opnseq` (text x2), `opncode` (text x2), `sub` (hidden x2), `opndesc` (text x2), `cc` (text x2), `mc` (text x2), `hoursmins` (text x2), `nooperators` (text x2), `setup` (text x2), `outsidecode` (text x2)

Buttons: `backbutton`, `newbutton`

