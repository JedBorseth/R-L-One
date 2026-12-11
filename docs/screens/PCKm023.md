# PCKm023

Maintain Resource Calendar: the factory-wide planning hours per day for a year (opened from the
Works Order Plan board, `PCKm023.exe?Action=Calledin`). Not on the menu.

Sanitized inventory from read-only opens (2026-12-11, production & planning research; plain open
and `ValidateYear` only). Field names and types only.

- Actions in the page script: `ValidateYear` (year onchange), `Create` (New, for a year not set
  up), `Update`, `Delete` (confirm "Delete - Are You Sure?")
- Grid: 12 rows (`pcmon` month label, hidden `sub`), per day `pc01`..`pc31` (hours, text, max 5)
  and hidden `class01`..`class31` (day class, as on `WIPm016`: W weekend, R marked day, X no date)
- Other: `year` (text, 4), hidden `errormesg`, `updatetype` (A = year on file, C = new),
  `searchflag`, `focusfield`

Observed (2026-12-11): 2026 and 2027 both on file, 9.5 h Monday-Friday, 0 at weekends, no marked
days. This differs from the per-machine Production Calendar (`WIPm016`), where Mondays are 0 h
from December 2026.
