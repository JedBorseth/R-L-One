---
title: Pick the roll a job runs off
summary: On a job sheeted from a roll, pick the roll in stock with the linear feet filled in from the sheet size and quantity; the feet are held and come off when the run is booked.
screens: ["/production/$woNo"]
roles: [production, manager, admin]
---

# Pick the roll a job runs off

A job whose board grade is a roll grade (Masonite or chipboard) is sheeted off a roll. Pick the
roll when you plan the job: RL One fills in the linear feet, holds them on the roll for the job,
and takes them off the roll when the run is booked. Nobody has to remember **Use on job** on
Roll stock afterwards.

## Where

On the job → the **Roll** panel (next to Board). It only shows on a job whose item's board grade
is set up in [Roll grades](../purchasing-stock/roll-grades.md). Picking or changing the roll
needs `production.edit`; seeing it needs `production.view`.

## Steps

1. Click **Pick roll**.
2. The rolls of the grade in stock are listed, the one to start with first and ticked (**Least
   waste**): the width that wastes least, and on it the oldest roll with the feet free. Each row
   shows the feet **Free** (what the roll holds less what other jobs have planned off it), how
   many sheets go across, the trim, and the feet the job **takes** off it. Tick another roll to
   change it.
3. **Linear feet** fills in for the roll ticked. Change it if you know better.
4. **Set-up waste (lin ft)**: feet added to the job's first roll for setting up. 0 until set.
5. Click **Plan roll**.

The panel then shows a line for each roll: its part and location, its layout (sheets across, cuts
× cut length), trim, the linear feet and where they come from (worked out, or typed), and **Held**.

## How the feet are worked out

- Sheets across = roll width ÷ the sheet's size across the roll, rounded down.
- Cuts = sheets needed (as ordered, before any cut-down to press sheets) ÷ sheets across, rounded up.
- Linear feet = cuts × the cut length in inches ÷ 12, plus the set-up waste.

The sheet is tried both ways across the roll, unless the grade is directional, and the way that
takes less board wins. For example, 1,000 sheets 24" × 30" off a 48" roll: 24" across is 2
across, 500 cuts × 30" = **1,250 lin ft** with no trim; 30" across would be 1 across, 1,000 cuts
× 24" = 2,000 lin ft with 18" trim. RL One fills in 1,250.

## Change or add a roll

- **Change** on a roll: pick another roll or change its feet. Feet you type are kept ("typed");
  feet left as worked out follow the job, so a change of quantity recalculates them.
- **Add a roll**: when a roll is too short, the panel warns "too short for the feet planned off
  it". Add a second roll: the first gives what it has free, the second takes the rest.
- Once a roll has been used on the job, the rolls still planned cover only the sheets it left.
  Feet returned to stock count as still to run.
- **Remove** takes a roll off the job and releases its feet.

## When the run is booked

[Book production](book-production.md) shows **Roll used** with each planned roll's feet filled
in. Change them to the feet actually used (0 leaves the roll unused), then **Book**. The roll's
weight comes down by those feet, the job is costed with it, and the panel shows "Used … off
roll #…" with the date. Bookings from the tablet or in a batch use the planned feet. Booking a
job whose roll is planned is not refused for board not issued: the roll is issued as it books.

## Good to know

- Held feet show on [Roll stock](../purchasing-stock/roll-stock.md) (**Held** on the roll,
  **Held for jobs** by width) and count once: they are not open job demand as well, so [Roll
  stock to order](../purchasing-stock/roll-stock-to-order.md) does not order them twice.
- A cancelled or completed job holds nothing.
- **Use on job** on Roll stock still works for corrections and one-off use. Using a planned roll
  on its job there marks the plan used, so the feet are never taken twice.
- A roll held for another job (allocated) is not offered.

## Coming from the old system

New in RL One: the old system had no roll stock.

## Related

- [Roll stock](../purchasing-stock/roll-stock.md)
- [Book production in the office](book-production.md)
- [The job page](job-page.md)
