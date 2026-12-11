# UTLm001: Users (Maintain Users)

Field inventory from a read-only open of the screen (no action sent) on 2026-12-11. Names are the HTML form inputs; values are omitted (only option codes/labels of selects are listed). `xN` = the input repeats N times (a table column).

- Page title: ``
- Actions in the screen's JavaScript: `Delete`, `Search`, `SearchCOORD`, `SearchPrinter`, `Update`, `ValidatePrinter`, `ValidateSalescoord`
- Confirm prompts: 'Delete - Are You Sure?'
- Buttons: Module Security
- Programs it links to: `SERdbreps.exe`, `SERdzprintq.exe`, `SERdzuser.exe`, `UTLm001s.exe`

## Visible inputs

| Name | Type | Repeats | Options |
| --- | --- | --- | --- |
| `userlogin` | text |  |  |
| `username` | text |  |  |
| `userpassword` | text |  |  |
| `userno` | text |  |  |
| `usercompany1` | text |  |  |
| `usercompany2` | text |  |  |
| `usercompany3` | text |  |  |
| `usercompany4` | text |  |  |
| `usercompany5` | text |  |  |
| `usercompany6` | text |  |  |
| `usercompany7` | text |  |  |
| `usercompany8` | text |  |  |
| `usercompany9` | text |  |  |
| `usercompany10` | text |  |  |
| `userit` | checkbox |  |  |
| `userdirector` | checkbox |  |  |
| `userpersonnel` | checkbox |  |  |
| `usersales` | checkbox |  |  |
| `useraccounts` | checkbox |  |  |
| `userpurchasing` | checkbox |  |  |
| `userengineering` | checkbox |  |  |
| `userplanning` | checkbox |  |  |
| `userstores` | checkbox |  |  |
| `usershopfloor` | checkbox |  |  |
| `usersupervisor` | checkbox |  |  |
| `userteamleader` | checkbox |  |  |
| `updatebutton` | button |  |  |
| `deletebutton` | button |  |  |
| `screenmsg` | text |  |  |
| `norecs` | select |  | 010=10, 025=25, 050=50, 075=75, 100=100, 200=200, 500=500, 999=1000 |
| `allmenuitems` | checkbox |  |  |
| `printerno` | text |  |  |
| `printerdesc` | text |  |  |
| `viewimmediately` | checkbox |  |  |
| `nonstdmenu` | text |  |  |
| `lastyear` | checkbox |  |  |
| `modulebutton` | button |  |  |
| `emailadd` | text |  |  |
| `lang` | select |  | =English, 1=Spanish, 2=French, 3=German, 4=Dutch, 5=Bespoke |
| `defaultlocn` | text |  |  |
| `salescoordcode` | text |  |  |
| `salescoordname` | text |  |  |
| `poapp` | checkbox |  |  |
| `invapp` | checkbox |  |  |
| `userdisabled` | checkbox |  |  |
| `lastlogin` | text |  |  |
| `lastauth` | text |  |  |
| `ipaddress` | text |  |  |
| `restrictedaccess` | checkbox |  |  |
| `restrictedstarthours` | text |  |  |
| `restrictedstartmins` | text |  |  |
| `restrictedendhours` | text |  |  |
| `restrictedendmins` | text |  |  |
| `menuedit` | checkbox |  |  |

## Hidden inputs (state and flags)

`errormesg`, `updatetype`, `searchflag`, `whichfield`, `multistocklocns`, `poapproval`, `invapproval`, `portalinuse`

## Screen labels (visible text, truncated)

Maintain Users Login Name Password User No Company Security IT Director Personnel Sales Accounts Purchasing Engineering Planning Stores Shopfloor Supervisor Team Leader Max Search Results 10 25 50 75 100 200 500 1000 View All Menu Items Default Printer View Prints Immediately Non Standard Menu Access Last Year Data Email Address Language English Spanish French German Dutch Bespoke Default Stock Location Sales Coordinator Code Authorise POs? Authorise Invoices? Disabled Last Login IP Address Restricted Access Start Time End Time Allow Menu Edit?
