# STKw002: field inventory

Sanitized: field names, action names, prompts, visible labels and select options only, from opening the program with no action (read-only GET, 2026-12-11). No record values. Source for behaviour: docs/functional/03-purchasing-inventory.md.

## Actions (Action.value literals in the page script)

`Next`, `Prev`, `Refresh`

## Confirm / alert prompts

(none)

## Visible labels

Detail; Physical Stock; Server; Time; Transaction Type; User Name

## Form fields

`audittype` `downpos` `inputbutton1` `norecs` `returnerror` `storepart` `trandate` `trandetail` `trantime` `trantype` `tranusername`

## Select options

- `norecs`: 10, 25, 50, 75, 100, 200, 500, 1000
- `audittype`: Chronological Summary, Stock Adjustments, Scrapped Material, SOP Issues, D/C Advised Usage, Factory Made/Goods Receipts, Miscellaneous Issues, Miscellaneous Receipts, Bin Movement Issues, Bin Movement Receipts
