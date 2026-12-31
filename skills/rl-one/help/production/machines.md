---
title: Machines
summary: Set up a machine's speeds, crew, sheet sizes, rates, capabilities, alternates and where it sits on the planning board.
screens: ["/setup/machines"]
roles: [manager, admin, production, readonly]
---

# Machines

Each machine (work centre) has its run speed, setup time, crew, the sheet sizes it takes, its
hourly rates and what it can do. Quoting, the job's route, the planning board and the reports all
use them.

## Where

Setup → Machines and rates → **Machines**. Needs `setup.view` to look; `machines.edit`
(Production / Planning, Manager, Admin) to change.
Hourly rates show only to staff with `costs.view`.

## Steps: add or change a machine

1. Press **New machine**, or **Edit** on a row.
2. **Code** (1–6 letters or digits), **Description**, **Operation**, **Cost centre**.
3. **Speed and crew**: **Run speed (/h)** (pieces an hour), **Setup (min)**, **Crew**, and
   **Extra operators** **On sheets wider than** / **Or longer than** (inches). **Day starts**.
4. **Sheet sizes it takes**: Width from/to, Length from/to, Panel from/to, Cut length from/to,
   Width trim, Length trim, in inches (e.g. 34.5). Blank is no limit.
5. **Hourly rates**: Labour, Variable overheads, Fixed overheads. Once a machine has any, every
   quote whose [quoting rates](../estimating/quoting-rates.md) name it is priced from them.
6. **Minimums and waste**: Minimum order quantity, Minimum order charge, Board waste (%), Least
   board per order (ft²), Largest order quantity.
7. **Tooling**: Most tools, Most knives, Most reverse tools. A job needs a scoring tool for each
   cross score line, a reverse tool instead for each line its item marks as a reverse score,
   and a knife for each slit across the width. Blank is no limit.
8. **Alternate machines**: up to five, in order, each with the widths it takes. **Add
   alternate**.
9. **Capabilities**: die cutter, slotter, slitter, gluer, stitcher, printer, case maker,
   assembler, stripper, hand work, slit scorer, flute feed either way. Fill them in for every
   machine: a die-cut job on machines with none says RL One can't tell whether it die cuts.
10. **Planning board**: **Planned on** (Its own line on the board, Not on the board, or another
    machine's line) and **Board sequence** (its place down the board).
11. **Active**.
12. Tick **Update spec routes and open jobs** to carry the setup, speed and crew to item routes
    that can still change and to steps of open jobs not started yet.
13. Press **Add machine** or **Save machine**.

## No speed set

A machine with no **Run speed** says **No speed set** in the list, and a note above the list names
every one. Until it has a speed, a run on it takes no time in the plan and costs nothing. Many machines
came over from the old system with no speed, setup, crew or rates. Edit each, type the real
figures, and tick **Update spec routes and open jobs** so jobs already planned take them. Planning
and the job's page warn about the same machines and link here.

## Good to know

- Working hours come from the [production calendar](production-calendar.md), not the machine.
- A machine that only does assembly, stripping or hand work is booked by crew, with no hours,
  and has no tablet. Set its run speed and labour rate so its labour is costed.
- The sheet sizes, tools, knives and reverse tools are checked when a step is added to a job or
  its machine is changed on the job, and on the job's route (the planning board checks the sheet
  only); RL One warns and names the machines that fit.
  You can still use the machine.
- **Recost** on a row (for staff who can) recosts the items that use the machine.
- Use **Capability** and **Include inactive** to filter the list.
- **Sheet requests** under the list turns on a machine's **Request sheets** button for the
  forklift, one machine at a time (`machines.edit`). See
  [Request sheets and the Forklift screen](forklift.md).
- **Problems from the shop floor** under that turns on a machine's **Problem** button, one
  machine at a time, and sets who each kind of problem alerts (`machines.edit`). See
  [Report a problem from the shop floor](floor-problems.md).
- **History** at the top lists every change made here, by whom, with the old values
  ([A record's History](../general/record-history.md)).

## Coming from the old system

Replaces Maintain Machines (`WIPm002`) and its alternates (`WIPm002a`).

## Related

- [Production calendar](production-calendar.md)
- [Request sheets and the Forklift screen](forklift.md)
- [Report a problem from the shop floor](floor-problems.md)
- [The planning board](planning-board.md)
