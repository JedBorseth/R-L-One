---
title: Report a problem from the shop floor
summary: Operators report a problem with the job from the machine's tablet, with a photo; the people set for that kind are alerted and answer Seen or Fixed with a short reply.
screens: ["/floor-problems", "/floor", "/setup/machines"]
roles: [shopfloor, production, purchasing, manager, admin]
---

# Report a problem from the shop floor

An operator tells the office something is wrong without leaving the machine: bad board, a dull
die, a worn plate, a jam, a print that doesn't look right, a job sheet that doesn't match the CAD.
The right person is alerted at once, the photo stays with the job, and the operator sees on the
tablet when the office has seen it, what they said, and when it is fixed.

## Turn it on (managers)

It is off for every machine until a manager turns it on, so it can start on one machine.

1. Setup → **Machines**.
2. Under **Problems from the shop floor**, switch on the machine. A machine with sizes (the
   Jumbo, the AOPACK) is one switch, for its tablet.

While a machine is off its tablet shows nothing new. Needs `machines.edit` (Production /
Planning, Manager, Admin).

## Choose who is alerted (managers)

Setup → **Machines** → **Problems from the shop floor** → **Who is alerted**: one row for each
kind of problem. Press **Change** to pick:

- **People**: type a name or email and press **Add**. They must have signed in to RL One once.
- **Everyone with the role**: tick roles, such as Purchasing for board problems.

With nobody set for a kind, everyone with the **Admin**, **Manager** or **Production / Planning**
role is alerted, so nothing goes unheard. Someone whose
roles can't open jobs is never alerted.

Suggested to start: Board → Purchasing; Die and Print plate → whoever handles tooling; Machine →
maintenance or Mike; Quality → the supervisor or Mike; Job sheet → Planning.

## Report a problem (operators)

1. Open the job on the machine's tablet.
2. Press **Problem** (under the forklift button).
3. Press the kind: **Board**, **Die**, **Print plate**, **Machine**, **Quality** or **Job
   sheet**. Each shows examples.
4. Press **Still running** or **Stopped**.
5. If it helps, press **Add a photo**: the camera opens. **Take it again** or **Remove** if it
   isn't right.
6. If it helps, type a note. It is optional.
7. Press **Send to the office**.
8. If you pressed **Stopped** and the job's clock is running, it then asks "Why is the machine
   down?" Press the reason to start the [downtime](floor-downtime.md) clock.

No need to type the job number: RL One fills in the job, machine, item and who is running the
machine, and for board the supplier and PO, for a die or plate its number. The buttons are big
enough for gloves.

Under the button each problem on the job shows **Sent** (and who was alerted), then **Seen** by
who and when, then **Fixed**, with the office's reply, such as "OK to run".

Needs `production.book` (Shop floor, Production / Planning). Adding the photo puts it in the
job's Documents. It is not listed with the job's CAD and drawings on the tablet.

## Answer a problem (office)

The alert comes on the bell (and as a push on your phone or computer, if you turned that on):
"Problem reported on Job 1234 · AOL", with the kind, running or stopped, the operator and the
note. Press it to open the problem.

Production → **Shop floor problems** lists the open problems: stopped machines first, then the
longest waiting, with how long each has waited. Each is one line: the kind, whether the machine is
running or stopped, the job, machine and operator, the item and customer, the board's supplier
and PO or the die or plate, the note, the photo and the reply. **Fixed** shows the last 30 days.

1. Press **Answer**. The photo shows; press it to open it full size.
2. Pick a reply (**OK to run**, **Stop and wait**, **On my way**, **Run the next job**) or type a
   short one.
3. Press **Seen** to tell the operator you have it, or **Fixed** when it is sorted. Once seen,
   **Send reply** sends another reply.

Anyone who can see jobs may answer (`production.view`), so a supervisor on the Shop floor role can
too. A fixed problem can't be answered again.

## Where else it shows

- **Dashboard**: "Shop floor problems" in Waiting on you counts the problems not fixed yet
  (Overview, Production, Shop floor and Purchasing dashboards; not for read-only staff).
- **The job's page**: "Problems from the shop floor", with each photo. The photo is also in the
  job's **Documents**.
- **Notification settings**: the **Problems** row turns the push off (for problems with
  deliveries too).

## Good to know

- Screens update by themselves; the tablet shows the answer without a refresh.
- The button is on a job's screen: a breakdown with no job open is reported from the job that was
  running.
- Not built yet: alerting a backup person when nobody answers in time, and counts of problems by
  die, plate, machine and supplier.

## Coming from the old system

New in RL One; the old system had nothing like it.

## Related

- [Set up a shop floor tablet](floor-tablet.md)
- [Request sheets and the Forklift screen](forklift.md)
- [Machines](machines.md)
