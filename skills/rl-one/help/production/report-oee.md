---
title: OEE by machine
summary: Overall equipment effectiveness per machine, availability times performance times quality, and how each figure is worked out.
screens: ["/reports/oee"]
roles: [production, manager, admin, readonly]
---

# OEE by machine

OEE (overall equipment effectiveness) says how much of each machine's planned time went into
good work at its standard speed.

## Where

Reports → Production reports → **OEE by machine**. Needs `production.view`.

## Steps

1. Set **From**, **To** and **Machine**.
2. Read each machine's row. A bar under the OEE makes a weak machine stand out.

## The columns

Machine, Description, Days, Hrs avail, Planned h, Setup h, Run h, Down h, Good, Scrap,
Availability, Performance, Quality, OEE.

## How it is worked out

- **Hrs avail**: working hours in the range from the calendar (Tuesday to Friday, plus a
  catch-up Monday or overtime day only when the machine ran).
- **Planned h**: the calendar's hours on each day the machine had time booked.
- **Availability** = (planned − down hours) ÷ planned.
- **Performance** = good plus scrap at the run speed, over the run hours booked. Over 100%
  counts as 100% and means the standard speed is probably set too low.
- **Quality** = good ÷ (good + scrap).
- **OEE** = availability × performance × quality. The total row weights each machine by its
  planned hours.

## Good to know

- Days a machine stood unstaffed are left out.
- Operations without a run speed, and hand work, are left out.

## Coming from the old system

New. The old system has no OEE.

## Related

- [Downtime report](report-downtime.md)
- [Waste report](report-waste.md)
