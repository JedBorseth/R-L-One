# WIPm016

Maintain Production Calendar: one machine's available hours per day for one year (Planning >
Maintain Prod Calendar). Read by the connector's `get_production_calendar`.

Sanitized inventory (from the connector's crawl snapshot and `writes/production_calendar.py`,
2026-12-11). Field names and types only.

- Actions: `Submit Query` (the browser's default submit when the year changes; vetted read on this
  screen only), `ValidateMC`, `New` (create a year: asks "First Saturday of Year", `satdd`),
  `Update`, `UpdateAll` ("Apply To All Machines"), `Delete` (confirm)
- Inputs: `year`, `machine`, `costcentre`, `satdd` (first Saturday, new year only)
- Grid: per month `pcmon`; per day `pc01`..`pc31` (hours) and hidden `class01`..`class31`
  (W weekend, R marked weekday = holiday or short day, X no such date)
- Hidden: `rectype` (B = calendars kept per machine, this system; A = per cost centre),
  `updatetype` (A on file, C "CALENDAR NOT SET UP"), `focusfield`
