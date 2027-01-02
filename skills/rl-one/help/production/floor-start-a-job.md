---
title: Start a job on the tablet
summary: Find your next job on the machine's tablet, read what to make, and start setup or run.
screens: ["/floor"]
roles: [shopfloor, production, manager, admin]
words: [run a job, start a job, make a job]
---

# Start a job on the tablet

## Find the job

The left side shows today's jobs for this machine in run order, with how many there are and
how much is left to run. Late work is first. The next two weeks are underneath, by day.

Each job shows the customer, the item and its [item flags](../estimating/item-flags.md), how
many to run and about how long, when it is due, the sheet to fetch (and **Cut to**, when the
machine runs a smaller one cut from it), the board and where it is, the die, the plate and its
colours, and the first line of its notes. A machine with no run speed set up has no times: the
total then says how many jobs it leaves out ("about 1 h 30 min + 3 jobs with no time set"). On a machine with sizes (the
Jumbo), a blue tag says which size it runs on.

A job that runs on several machines says which step yours is:

- **Step 1 of 3, the current step** (green): run this one now.
- **Step 2 of 3, after step 1, ZZM1** (dashed, greyed): it is coming. ZZM1 runs first.
- **Step 2 of 3, in progress**: started here while the step before it is still going.
- **Step 1 of 3, all booked**: all made, but not marked finished.

When the step before yours is finished, yours turns green by itself.

Jobs marked **Order shipped in full** or **Order closed short** are under **Order already shipped**, after today's work and
out of its count: nobody is waiting for them. You can still open and run one; ask the office first.

Open a job one of three ways:

- **Press** the job.
- **Scan** the barcode on its job sheet.
- Press **Search** (top), type the job number, press Enter.

## Read the job

Every job shows the same five things in the same place at the top: **Job** number, **Item**
number, **Customer PO**, **Customer** and **Due** date (MM/DD/YY). Beside the item's name are its
[item flags](../estimating/item-flags.md), with their names. Then, most needed first:

- How many **to run**. When the machine before yours is finished and made fewer, it says so:
  "Only 235 came from ZZM1".
- **Where the job goes**: **Came from** (the machine before yours, or "First step: the board"),
  **You are here**, and **Goes to** (the next machine, outwork, or "Last step: book to stock").
- The job's buttons: **Print job sheet**, **Print production tag** and **Skip for now** (below).
- **CAD and drawings**: the files on the item, the job, and its die and plates. When there is a
  CAD, a blue band says **This job has a CAD. Follow the CAD above all else.** and **Open the
  CAD** opens it: the current, approved CAD (the die's first, then the item's), with its
  revision and who approved it, or **Download the CAD** when it is a DXF or ArtiosCAD file. The
  CAD comes first in the list; an old revision is crossed out at the bottom, marked **Old
  revision, don't use**. If an item CAD that nobody approved looks older than the item version
  the job runs (it names an older revision, or was added before the version was made), the band
  turns red: **Stop and ask the office before you run**. Press a PDF or picture to open
  it on the whole screen; DXF and ArtiosCAD files can't be shown on a tablet: download them or
  open them on a PC. The office attaches them on the item's, job's, die's or plate's **Files**.
- **Die and plates**: the die number and the plate number, each with where it is kept. "Where it
  is kept is not recorded: ask the office" when nobody has recorded it.
- **Ink**: only on a job that prints.
- Any notes (read them).
- **Notes for next time** (below).
- **What to make**: the drawing and its sizes in inches. Zoom it with **+** and **−** (or pinch
  with two fingers, and drag with one), **Fit** to see it all again, and **Enlarge the drawing**
  for the whole screen, where it zooms the same way.
- **Board**: sheet size (W × L), grade, sheets needed, and where the board is.
- **Packing**: how many on a pallet, bundles.
- **Route**: every step of the job. "This machine" is yours; "runs before this machine" is the
  step you wait for.
- **Booked here**: what is already booked, so you don't count it twice. A correction the
  office made says "Corrected by" and who made it.
- **Up next: get them ready**: the next jobs on today's list, so their die, plates and board can
  be got ready. Press one to open it.

## Notes for next time

Something to remember the next time this item runs ("feed print side up", "slow down on the
last 200")? Press **Add a note**, type it, pick **ZZM1 only** (this machine) or **Every
machine**, and press **Save note**. The note shows on the job screen every time the item runs,
with who wrote it, the operator, the job and the date. Notes for other machines are behind a
button.

You can change or remove your own notes (the pencil button). The office (`production.edit`: Order
desk, Production / Planning, Manager, Admin) can change or remove anyone's.

## Change the order of today's jobs

The list runs in the order planning set. To run them in another order:

1. Press **Change order** (above today's jobs).
2. Drag a job by its handle, or use the up and down arrows; **Last** sends it to the end.
3. Press **Save order**.

The new order is saved, so the office and the other tablets see it too. Jobs left from earlier days are planned for today when you save. Only today's list can be changed: jobs for later days
stay where planning put them.

On an open job, **Skip for now** sends it to the end of today's list (the order is saved the same
way) and opens the job list again.

## Start

On the right (or at the bottom) it says **Ready to start**, or **Not its turn yet** when another
step runs first (you can still start it).

**Can't start this job** always says why and who sorts it out, for example "The board for this
job is not in yet, due 12/28/26. See purchasing." or "Time on this step is entered by hand, not
timed. The office books it on the job's page."

An amber note above the buttons says when something is not right but you can still start: the
job sheet has not been printed ("See planning."), nothing has reached your step yet from the
machine before ("See the ZZM1 operator, or the office."), or a die, plate or ink is still to come
("See purchasing."). The buttons still work. Press one:

- **Start setup**
- **Start run**
- **Start downtime**

The clock starts. Its colour tells you what it is timing.

## Flags on a job

- **On hold: …** (red): the office put the job on hold, and this is why. You can't start it until
  they release it. See planning. If you were already running it, stop and book as usual.
- **Job sheet printed MM/DD/YY is void: …** (red): the office changed the job after printing it, and
  this is what ("quantity changed from 1,000", "item changed to ZZ100.1"). The sheet you have is wrong: get the new one before
  you run it.
- **No board issued**: you can't start. Press **Issue board** in the red box, or see the warehouse.
- **Job sheet not printed** (amber): the office has not printed or marked the job sheet. You can
  still start it; tell the office.
- **Nothing here yet from ZZM1** (amber): the step before yours has booked no good yet. You can
  still start it.
- **Board due …**, **Board late**, **Board in, not issued**, **Board 300 of 350 in**: where the board is.
  **Board late for this run** means it comes after the day the job is planned for.
- **Behind, from 12 Dec**: it should have run already.
- **Kit**, **Hand work**, **Time by hand**: not timed here. The office books it.

## Good to know

- A job marked **Sample 1** makes a sample for a customer. Read its notes: they say what was asked
  for. Its boxes don't go to stock, so the tablet has no **Book to stock** for it.
- Setup shows minutes left of the planned setup. Run shows how many should be made by now. It
  is a guide only.
- One timer runs on a machine at a time (except multi-op work, timed together).
- Started the wrong one? See [Pause or stop](floor-pause-and-stop.md): **Started by mistake?**

## Related

- [Production tags](production-tags.md)
- [Print job sheets](print-job-sheets.md)
- [Pause or stop the clock](floor-pause-and-stop.md)
- [Record downtime](floor-downtime.md)
