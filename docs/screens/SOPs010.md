# SOPs010: Period End

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: ``
- Actions in the screen's JavaScript: `Update`
- Confirm prompts: 'Are You Sure You Wish To Close The Current Period?'
- Buttons: Submit Query
- Programs it links to: none

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `updatebutton` | button |  |  |
| `currperiod` | text |  |  |
| `nextperiod` | text |  |  |
| `renumber` | checkbox |  |  |
| `clearingper` | text |  |  |

## Hidden inputs (state and flags)

`errormesg`, `printid`

## Screen labels (visible text, truncated)

Period End Routine Current Open Period Next Period Do You Wish To Re-number Retained Items? Clearing Periods
