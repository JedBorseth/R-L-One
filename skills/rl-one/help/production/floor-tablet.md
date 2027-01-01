---
title: Set up a shop floor tablet
summary: Open Shop floor on the tablet at a machine, pick the machine, and say who is running it.
screens: ["/floor"]
roles: [shopfloor, production, manager, admin]
---

# Set up a shop floor tablet

Each machine has a tablet. It shows the machine's jobs and a clock for setup, run and downtime.

A machine with several sizes is **one** tablet. The Jumbo's small, medium and large (JSP, JMP,
JLP) are all on the JSP tablet, and the AOPACK's large, small and the slitter (AOL, AOS, SLI)
on the AOL tablet. It lists the jobs of every size together, says which size each job runs on,
and times one job at a time across them. Which machines share a tablet follows their planning
line (Setup → Machines, **Planning line**).

## Where

Production → **Shop floor**. To open it you need `production.view`. To start timers you need
`production.book` (the **Shop floor** role has it).

## First time on a tablet

1. Sign in with your Microsoft 365 account.
2. Open **Shop floor**.
3. "Which machine is this tablet at?" Press your machine. The tablet remembers it. A machine
   with sizes shows once, with the others under it ("With JMP, JLP").

## Say who is running the machine

1. At the top, press **Who is running it?**
2. Press your name.
3. Signed in with **your own** account? Tick **I'm signed in with my own account: always use my
   name**. Then every timer is yours, on any tablet.
4. On a shared tablet, leave it unticked. Pick your name each shift.

While a clock runs the name button is replaced by **Hand over**: see
[Shift change](floor-pause-and-stop.md#shift-change-hand-over-the-clock).

If your name is not there, ask the office to add you (Setup → Code tables → Operators).

## The top of the screen

- The machine, and the other sizes on its tablet.
- The time and the day. Press the day for the **Calendar**: a month of this machine's working
  days, closed days greyed out, with how many jobs are planned each day. **‹** and **›** change
  the month.
- **Search** (or Ctrl+K on a keyboard): type a job number, a die or plate number, a customer or
  an item. It finds jobs, dies and printing plates only. A job opens on the tablet; a die or
  plate shows where it is kept, its condition, size and the items it makes. A whole job number
  and Enter opens the job at once.

## Notices from planning

Planning can send a notice to the tablets. It pops up over everything and stays until somebody
presses **Got it**: a touch outside or Escape does not close it. Several notices show one after
the other. Planning sees which tablets closed it and who was running the machine.

With no job open, the right side shows **Booked today** (made, scrap, steps finished, and the
setup, run and downtime booked on this machine today by anyone) and **Coming up** (the next
days' jobs). A job with two steps on the machine, such as cutting and stripping, counts its boxes
once in **Made**. A clock that ran past midnight shows only today's hours here, and a correction to
yesterday's booking changes yesterday, not today.

## Rush jobs

A job with a red **RUSH** mark goes before others. The office sets it on the order or the job. It
does not move the job in the list: run the list in its order unless planning says so.

## The Menu

Press **Menu** (top right) for:

- **Change machine**
- **Full screen** / **Leave full screen**
- **Dark screen** / **Light screen**
- **Office screens**: back to the rest of RL One
- **Sign out**

## Good to know

- "Can't reach the server": the timer is safe and keeps counting. The screen catches up by
  itself. It shows within about a minute of the server going down, even if nobody touches the
  tablet, and straight away when the Wi-Fi drops.
- A tablet that has been signed out goes to the sign-in page by itself; sign in and it comes back
  to the shop floor.
- If it says your account can't book production, ask an admin for the Shop floor role.
- Hand work machines have no tablet: the office books the crew.
- The office can link your account to your name too (Setup → Code tables → Operators).

## Coming from the old system

Replaces the run screen of Shopfloor Data Collection (`PCKt037a`), which ran on a PC.

## Related

- [Start a job on the tablet](floor-start-a-job.md)
- [Request sheets from the forklift](forklift.md), once a manager turns it on for the machine
- [Report a problem](floor-problems.md), once a manager turns it on for the machine
