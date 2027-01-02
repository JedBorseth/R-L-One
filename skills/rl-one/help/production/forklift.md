---
title: Request sheets and the Forklift screen
summary: Operators ask the forklift for sheets from the machine's tablet; the driver sees the requests, what each machine runs and what is next.
screens: ["/forklift", "/floor", "/setup/machines"]
roles: [shopfloor, production, purchasing, manager, admin]
---

# Request sheets and the Forklift screen

Operators ask the forklift driver for the next load with one tap on the machine's tablet, so
nobody stands waiting for sheets. The driver has the **Forklift** screen on a tablet on the
forklift: the requests, what each machine is running and what is next.

## Turn it on (managers)

It is off for every machine until a manager turns it on, so it can start on one machine.

1. Setup → **Machines**.
2. Under **Sheet requests**, switch on the machine. A machine with sizes (the Jumbo, the
   AOPACK) is one switch, for its tablet.

Needs `machines.edit` (Production / Planning, Manager, Admin). While a machine is off its tablet
shows nothing new. The
Forklift screen works either way and marks the machines that **Take requests**.

## Ask for sheets (operators)

1. Open the job on the machine's tablet.
2. Press **Request sheets**. The job gives the sheet size, board grade and how many sheets:
   nothing to type.
3. Press when you need it: **Need now**, **In 15 min** or **In 30 min**.

Under the button each request shows **Requested**, then **On the way** with the driver's name,
then **Delivered**. Press **Cancel** to call one off before it is delivered.

- **Part loads:** a big job can take several trips. Once a load is on the way, press the button
  again for the next one. A second press while one still waits for a driver is refused.
- **Later machines** (a step after another machine, such as a gluer after the press) ask for the
  work from the machine before instead: the button says **Request work from GL1** and the
  quantity is the pieces left to run.
- **Something else:** the same window has **Pick up pallets**, **Empty pallets** and **Scrap
  removal**. A job with no board shows **Call the forklift** with just these.
- How many sheets is what [Issue board](issue-board.md) issues, its extra sheets included (or what
  was issued, when that is more), less what the counts booked so far have used: it is a guide.

Needs `production.book` (Shop floor, Production / Planning).

## The Forklift screen (drivers)

Production → **Forklift**. Needs `production.view`. It fills the screen and has big text; use
it only when the forklift is stopped.

- **Requests** at the top, most urgent first, with how long each has waited and when it is
  needed. Press **Got it** to take one: it shows **On the way** and your name, so a second
  driver knows. Press **Delivered** when it is at the machine; the operator's tablet shows it at
  once. Delivered and cancelled requests stay, faded, for two hours.
  A request for sheets or work leaves the list when its job is cancelled or its step is done;
  pallets and scrap stay until they are taken.
- **Machines:** what each machine is running (setting up, running, down or paused, and who is
  on it), about how much is left, and the next two jobs with sheet size and how many sheets.
- **Stage next:** next jobs whose sheets are in but not yet delivered to the machine.
- **Not in yet:** next jobs still waiting on board, with the date expected from
  [Expected deliveries](../purchasing-stock/expected-deliveries.md) (AM or PM, confirmed or
  not, and the PO), or **Not ordered**.
- Each job shows its item's flags.
- **Turn sound on** to chime when a new request comes in. The tablet remembers it.
- **Move a pallet**: scan its load tag (on the Forklift screen itself is fine: the window opens on
  that pallet), then the location's label, and go on with the next pallet: tag,
  label, tag, label, without touching the screen or waiting. It doesn't matter which box the cursor is
  in. Each pallet moves once, and the window says what is still **Saving**.
  Without a scanner, type the pallet number (`274`, `#274` or `P274`) and press
  **Find**. It shows where the pallet is now and what is on it: press the location it goes to. The
  window stays open for the next pallet, with **Put at … again** for the same place, and **Undo**
  puts the last one back. If somebody has moved the pallet since you found it, nothing is moved: it
  says where the pallet is now and who took it there, and pressing a location again moves it from there.
  A location goes to the tag scanned last. Scan the wrong tag, and the next one takes its place; the
  first is listed under **Still where they were**, to press if you want it after all. A pallet that
  could not be moved stays listed in red with the reason. Under **Where to** you can scan or type the
  location and press Enter in place of pressing it. Opened on a pallet you don't want to move, close the
  window: nothing is lost, and it doesn't ask.
- **Deliveries coming in** opens the forklift view of Expected deliveries (with `stock.view`).

Pressing **Got it** or **Delivered** needs `production.book` or `stock.edit` (Production / Planning,
Shop floor, Purchasing, Warehouse / Shipping).

## Good to know

- No prices and no board locations: drivers know where the board is.
- What runs next follows the machine's run order, as on the tablet: when an operator drags their
  list into another order, the Forklift screen follows it.
- Every time is kept (asked, taken, delivered), so the wait at each machine can be measured.
- Screens update by themselves; nothing needs a refresh.

## Coming from the old system

New in RL One; the old system had nothing like it.

## Related

- [Set up a shop floor tablet](floor-tablet.md)
- [Start a job on the tablet](floor-start-a-job.md)
- [Machines](machines.md)
- [Expected deliveries](../purchasing-stock/expected-deliveries.md)
