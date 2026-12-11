# PCKm014

Flutes maintenance (glue flap, take-up, board thickness, stack height, cell differences).

Sanitized inventory from read-only probes of the live system (2026-12-11, sales & estimating research; opened with Display/Refresh/Validate* only, on test records ZZTEST / spec 200257 / order 300139 where a record was needed): field names, types, sizes and select options only. No record values. See docs/functional/01-sales-estimating.md for meaning.

## Page `PCKm014_B`

- Title: orderlineBOX - PCKm014
- Actions in the page script: `Delete`, `Update`, `ValidateFlute`
- Confirm prompts: Delete - Are You Sure?
- Programs it links to: `PCKSERuqflutes`
- Screen labels (in page order): Maintain Style Flutes | Flute | Description | Board Flutes | Default Glue Flap | End Cell Difference | To | 16ths | Board Thickness | Pallet Stack Height Qty

| Field | Type | Max | Read-only | Options |
| --- | --- | --- | --- | --- |
| `errormesg` | hidden |  |  |  |
| `screenmsg` | text | 11 |  |  |
| `focusfield` | hidden |  |  |  |
| `searchflag` | hidden |  |  |  |
| `flute` | text | 1 |  |  |
| `glueflap` | text | 3 |  |  |
| `boardflute1` | text | 2 |  |  |
| `boardflute2` | text | 2 |  |  |
| `boardflute3` | text | 2 |  |  |
| `updatetype` | hidden |  |  |  |
| `flutedesc` | text | 30 |  |  |
| `boardmaker` | hidden |  |  |  |
| `takeup` | text | 5 |  |  |
| `celldifffrom` | text | 2 |  |  |
| `celldiffto` | text | 2 |  |  |
| `allowdivisions` | hidden |  |  |  |
| `updatebuttonlit` | hidden |  |  |  |
| `deletebuttonlit` | hidden |  |  |  |
| `boardthickness` | text | 4 |  |  |
| `stackheight` | text | 4 |  |  |
| `imperial` | hidden |  |  |  |
| `glueflapfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `boardthicknessfrac` | select |  |  | "; 1/16"; 1/8"; 3/16"; 1/4"; 5/16"; 3/8"; 7/16"; 1/2"; 9/16"; 5/8"; 11/16"; 3/4"; 13/16" ... |
| `impdecimal` | hidden |  |  |  |

Buttons: `deletebutton`, `updatebutton`

