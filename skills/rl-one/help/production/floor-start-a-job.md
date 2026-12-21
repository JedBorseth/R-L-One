---
title: Start a job on the tablet
summary: Find your next job on the machine's tablet, read what to make, and start setup or run.
screens: ["/floor"]
roles: [shopfloor, production, manager, admin]
---

# Start a job on the tablet

## Find the job

The left side shows today's jobs for this machine in run order, with how many there are and
how much is left to run. Late work is first. The next two weeks are underneath, by day.

Each job shows the customer, the item, how many to run and about how long, when it is due, the
sheet size, the board and where it is, the die, the plate and its colours, and the first line
of its notes. On a machine with sizes (the Jumbo), a blue tag says which size it runs on.

A job that runs on several machines says which step yours is:

- **Step 1 of 3, the current step** (green): run this one now.
- **Step 2 of 3, after step 1, ZZM1** (dashed, greyed): it is coming. ZZM1 runs first.
- **Step 2 of 3, in progress**: started here while the step before it is still going.
- **Step 1 of 3, all booked**: all made, but not marked finished.

When the step before yours is finished, yours turns green by itself.

Open a job one of three ways:

- **Press** the job.
- **Scan** the barcode on its job sheet.
- Press **Search** (top), type the job number, press Enter.

## Read the job

The job shows, most needed first:

- How many **to run**.
- **CAD and drawings**: the files on the item and the job. Press a PDF or picture to open it on
  the whole screen (pinch to zoom; **Close** to go back). DXF and ArtiosCAD files can't be shown
  on a tablet: download them or open them on a PC. The office attaches them on the item's or
  job's **Files**.
- Any notes (read them).
- **What to make**: the drawing and its sizes in inches. Press the drawing to make it big.
- **Board**: sheet size (W × L), grade, sheets needed, and where the board is.
- **Packing**: how many on a pallet, bundles.
- **Route**: where the job has been and goes next. "This machine" is yours;
  "runs before this machine" is the step you wait for.
- **Booked here**: what is already booked, so you don't count it twice.

## Start

On the right (or at the bottom) it says **Ready to start**, or **Not its turn yet** when another
step runs first (you can still start it). If the job sheet has not been printed, or nothing has
reached your step yet, an amber note above the buttons says so, for example "Job sheet not
printed: start anyway?". The buttons still work. Press one:

- **Start setup**
- **Start run**
- **Start downtime**

The clock starts. Its colour tells you what it is timing.

## Flags on a job

- **Job sheet printed MM/DD/YY is void: item changed to ZZ100.1** (red): the office moved the
  job to a corrected version of the item. The sheet you have is wrong: get the new one before
  you run it.
- **No board issued**: you can't start. Issue it, or ask the office.
- **Job sheet not printed** (amber): the office has not printed or marked the job sheet. You can
  still start it; tell the office.
- **Nothing here yet from ZZM1** (amber): the step before yours has booked no good yet. You can
  still start it.
- **Board due …**, **Board late**, **Board in, not issued**: where the board is.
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

- [Pause or stop the clock](floor-pause-and-stop.md)
- [Record downtime](floor-downtime.md)
