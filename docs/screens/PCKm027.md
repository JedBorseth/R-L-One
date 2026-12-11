# PCKm027: Maintain Zones

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: ``
- Actions in the screen's JavaScript: `Delete`, `Update`, `ValidateUnit`, `ValidateZone`
- Confirm prompts: 'Delete - Are You Sure?'
- Buttons: none
- Programs it links to: `PCKSERtdzones.exe`, `SERdsunits.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `zone` | text |  |  |
| `desc` | text |  |  |
| `updatebutton` | button |  |  |
| `deletebutton` | button |  |  |
| `screenmsg` | text |  |  |
| `price` | text |  |  |
| `stockunit` | text |  |  |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `searchflag`, `updatebuttonlit`, `deletebuttonlit`, `focusfield`

## Screen labels (visible text, truncated)

Maintain Delivery Zones Zone Description Price/Per
