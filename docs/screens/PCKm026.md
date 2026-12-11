# PCKm026: Maintain Vehicles

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: ``
- Actions in the screen's JavaScript: `Delete`, `Update`, `ValidateDriver`, `ValidateVehicle`
- Confirm prompts: 'Delete - Are You Sure?'
- Buttons: none
- Programs it links to: `PCKSERtddrivers.exe`, `PCKSERtdvehicles.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `vehiclereg` | text |  |  |
| `vehicletype` | text |  |  |
| `updatebutton` | button |  |  |
| `deletebutton` | button |  |  |
| `screenmsg` | text |  |  |
| `driverscode` | text |  |  |
| `driversname` | text |  |  |
| `vehicleunavailable` | checkbox |  |  |
| `stdpalletlen` | text |  |  |
| `stdpalletwid` | text |  |  |
| `stdpalletdep` | text |  |  |
| `stdpallettot` | text |  |  |
| `loadweight` | text |  |  |
| `grossweight` | text |  |  |
| `vehicleheight` | text |  |  |
| `taillift` | checkbox |  |  |
| `rearloading` | checkbox |  |  |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `searchflag`, `updatebuttonlit`, `deletebuttonlit`, `focusfield`

## Screen labels (visible text, truncated)

Maintain Vehicles Vehicle Type Registration Default Driver Unavailable Pallet Configuration Length Width Height Total Max Load Weight Max Gross Weight Vehicle Height Tail Lift Rear Loading lbs lbs ft x x
