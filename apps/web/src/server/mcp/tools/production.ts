import { mondayOf } from "../../../components/planning/model.ts";
import { addDays } from "../../../lib/format.ts";
import { CONFIRM, type McpTool, PAGE, readTool, type ToolCaller, writeTool } from "../tool.ts";

/** The last seven days: what a report covers when no range is given. */
const lastWeek = ({ today }: ToolCaller) => ({ from: addDays(today, -6), to: today });

/** Jobs, the plan, machines and crew, production reports, dies and plates. */
export const PRODUCTION_TOOLS: ReadonlyArray<McpTool> = [
  readTool("listWorksOrders", {
    title: "Find jobs",
    description:
      "Jobs (works orders), earliest due first: job number (woNo), order, customer and PO, " +
      "item, quantity, due date, status, next machine (outwork = with a supplier), earliest " +
      "planned day of a step still to do, quantity made and booked to stock, and when the job " +
      "sheet was printed. For work still to do always pass outstandingOnly: true (open and in " +
      "progress); without it complete and cancelled jobs come too. Overdue jobs: " +
      "outstandingOnly with lateOn set to today (dueFrom and dueTo include their day). Job " +
      "sheets still to print: outstandingOnly with jobSheetPrinted: false. machineCode keeps " +
      "jobs with a step not complete on that machine; toBookToStock those with goods made but " +
      "not in stock; a job with sample set makes that sample of its item for the customer, never " +
      "stock; search matches job or order number, customer, part number or description. " +
      "50 rows unless limit; page with offset. operationsBrief lists today's overdue jobs and " +
      "sheets in one call.",
    defaults: { limit: PAGE },
  }),
  readTool("getWorksOrder", {
    title: "Get a job",
    description:
      "One job by its number (woNo): every step (operations: id, machine, planned day, whether " +
      "its date is locked, planned, booked, scrapped and remaining quantity, hours still to do, " +
      "and whether it is the current step), its bookings, board needed (boardRequiredQty " +
      "sheets; boardTargetQty adds the stock board overage (boardOveragePct), boardTargetQty less issued is " +
      "still to issue, none once boardIssueCompletedAt is set), held and issued, stock booked, notes, and costs. Answers where a job is " +
      "and what is left on it. The steps' ids are the operationId the planning tools take. For " +
      "its board's PO and due date, call productionPlan with the job's customerCode and its due " +
      "date as dueFrom and dueTo.",
  }),
  readTool("productionPlan", {
    title: "Jobs and their board",
    description:
      "Outstanding jobs due on or before dueTo (default two weeks from today; overdue ones " +
      "included unless dueFrom is given), each with its route, next machine, planned day and " +
      "board: grade, sheets needed, where it is, supplier, PO and when it is due. board: " +
      '"short" lists the board shortages: jobs whose board is not here (not issued, held for ' +
      "the job or in free stock), even if it is on order and due in time, so read board.state " +
      "(to_order = nobody has ordered it; ordered; late; from_stock = cut from a stock sheet " +
      "there is too little of) and compare board.dueOn with " +
      'plannedOn. "in_stock" lists jobs that can run, with those that need no board and those ' +
      "brought over from the old system. Free stock is not reserved, so the same sheets can show " +
      "against several jobs. Narrow with customerCode, orderNo (one sales order) or dates; 50 rows unless limit.",
    defaults: ({ today }) => ({ dueTo: addDays(today, 14), limit: PAGE }),
  }),
  readTool("stockOnOrder", {
    title: "Stock on order and the jobs waiting",
    description:
      "Purchase order lines for board, rolls and parts not all received, with the job each is " +
      "for. Answers which jobs are planned before their board arrives: job.runsBeforeStock is " +
      "true, and those come first. job.waiting means the job still needs the line; late means " +
      "the line was due before today; job null means bought for stock. Roll quantities are " +
      "pounds. Outside work is in listOutwork. It takes no filter and may be too large to " +
      'return: then use productionPlan with board "short" and compare plannedOn with ' +
      "board.dueOn.",
    defaults: ({ today }) => ({ asOf: today }),
  }),
  readTool("machineSchedule", {
    title: "The plan by machine and day",
    description:
      "The production plan between two days: operations (each step planned: job, machine, day, " +
      "run order, quantity and hours left, due date, board, and late = planned after the job's " +
      "due date) and days (each machine's plannedHours against capacityHours). A day is over " +
      "capacity when plannedHours is more than capacityHours; 0 capacity means closed, catchUp " +
      "a Monday or overtime day. Hours planned are crew-hours, all counted on the day a step " +
      "starts. Machines that share a planning line (planningResourceCode in listMachines) " +
      "share the line's capacity: add their hours together. Defaults to today and the next two " +
      "days: give from and to together for other days (at most 92 apart), a few days at a time " +
      "for the whole plant, longer for one machineCode. Steps planned before from are not in " +
      "it: see planArrears.",
    defaults: ({ today }) => ({ from: today, to: addDays(today, 2) }),
  }),
  readTool("machineJobs", {
    title: "A machine's jobs",
    description:
      "What one machine has to run, in order: its steps planned on or before through (default " +
      "today) and not finished, however late. Each gives job, customer, quantity loaded (what " +
      "has reached the machine: 0 until the job sheet is printed), booked and left, hours, due " +
      "date, whether it can be booked now and which step it waits for. Set through to a later " +
      "day for what is coming up. machineCode is from listMachines.",
    defaults: ({ today }) => ({ through: today }),
  }),
  readTool("planArrears", {
    title: "Steps behind the plan",
    description:
      "Overdue steps: steps of outstanding jobs planned before a day (before, default today) and not " +
      "done, oldest first, with their operationId, machine, planned day, quantity and hours " +
      "left and the job's due date. A step can be overdue on the plan without its job being " +
      "past its due date, and the other way round (late jobs: listWorksOrders). An earlier before " +
      "gives only the oldest; if it is too large to return, go machine by machine with " +
      "machineJobs. Move them with rescheduleArrears.",
    defaults: ({ today }) => ({ before: today }),
  }),
  readTool("unplannedOperations", {
    title: "Steps with no planned day",
    description:
      "Every in-house step of an outstanding job that has no day on the plan (Planning's " +
      "Unscheduled drawer), earliest due first: operationId, job, machine, quantity and hours " +
      "left, due date, whether the job sheet is printed. It takes no filter; if it is too large " +
      "to return, planSuggestions lists the same steps in less detail. Jobs with no steps at " +
      "all are in listJobsWithoutRoute.",
  }),
  readTool("planSuggestions", {
    title: "Suggested days for unplanned steps",
    description:
      "The day RL One suggests for each step not planned yet, worked back from the job's due " +
      "date less the planning buffer, over each machine's working days. late means the job " +
      "should already have started, so it is suggested from today; finishesAfterDue that it " +
      "would still finish after its due date. It does not look at how full a day already is. " +
      "woNo gives one job, otherwise every job. Saves nothing: acceptPlanSuggestions does.",
  }),
  readTool("listJobsWithoutRoute", {
    title: "Jobs with no route",
    description:
      "Outstanding jobs with no steps at all, earliest due first, so they are on no machine's " +
      "plan and nobody sees them on the planning board. Items bought whole from a supplier are " +
      "left out. Someone has to add the steps on the job's page. Jobs with machineToChoose have " +
      "quoted steps nobody picked a machine for: those are on no plan until someone does, on the " +
      "job's page. hasRoute says whether the job has any other steps.",
  }),
  readTool("planWhatIf", {
    title: "Try plan moves without saving",
    description:
      "What the plan would be after some moves; nothing is saved. moves is a list applied in " +
      "order: operationId, plannedOn (a day, or null to take the step off the plan), and " +
      "optionally machineCode and position, exactly as moveOperation makes them, later steps " +
      "pushed too. from and to are the days to show (cover the days steps leave and land on; " +
      "keep it to a few: every machine is in the answer). Answers with schedule (read it as machineSchedule) and unplanned, " +
      "every step with no day. Use it to check capacity and due dates before moveOperation or " +
      "planOperation.",
  }),
  readTool("listMachines", {
    title: "List machines",
    description:
      "The machines in use: code (what other tools take as machineCode), name, operation, what " +
      "each can do (capabilities), crew (operators), run speed in blanks an hour, setup " +
      "minutes, the sheet sizes it takes in sixteenths of an inch (null = no limit), alternate " +
      "machines and hourly rates. planningResourceCode is the machine whose line on the " +
      "planning board it shares. Hours worked are not here: capacityHours in machineSchedule.",
  }),
  readTool("weekCrew", {
    title: "The week's crew",
    description:
      "Which operators are on which machine in a week. weekOf must be a Monday; it defaults to " +
      "this week's. Machines with nobody assigned are left out; the crew each machine needs is " +
      "operators in listMachines.",
    defaults: ({ today }) => ({ weekOf: mondayOf(today) }),
  }),
  readTool("runningTimers", {
    title: "What is running now",
    description:
      "The timers going on the shop floor tablets right now: machine, job, item, customer, " +
      "operator, kind (setup, run or down, with the downtime reason), when it started and " +
      "elapsedSeconds, pauses left out. pausedAt is set while it is paused. A machine not " +
      "listed has no timer on it, which does not prove it is standing.",
  }),
  readTool("listOutwork", {
    title: "Work with suppliers",
    description:
      "Outwork: job steps a supplier does (kind step) and items bought whole for an order " +
      "(whole_item), the ones with no PO yet (to_order) first, then by the day due back. " +
      "status: to_order, ordered (nothing recorded as sent), out, part_back, back. Gives the " +
      "job, order, customer, supplier, PO, quantities sent and received, dueBackOn and the " +
      "job's due date; overdue back is dueBackOn before today. What is back is left out unless " +
      "openOnly is false. woNo or orderNo gives one job's or order's. At most 500 rows.",
    defaults: { openOnly: true },
  }),
  readTool("productionReport", {
    title: "What was made",
    description:
      "What was booked, a line per day, operator, machine and job step: good and scrap " +
      "quantity, setup, run and down hours, and square feet of board. Answers what was made " +
      "yesterday, on a machine or by an operator. from and to include their day and default to " +
      "today; give both for other days. The whole plant fits for a few days at most; give " +
      "machineCode for longer, or use productionOee for totals by machine.",
    defaults: ({ today }) => ({ from: today, to: today }),
  }),
  readTool("productionDowntime", {
    title: "Downtime",
    description:
      "Down hours booked, a line per day, machine, reason, operator and job: why machines " +
      "stood. downHours, stops (how many times) and downCost at the machine's standard rates. " +
      "A null reason means none was given. Covers the last seven days unless from and to are " +
      "given (both days included, at most 366 days); machineCode gives one machine.",
    defaults: lastWeek,
  }),
  readTool("productionWaste", {
    title: "Scrap",
    description:
      "Scrap booked: lines (per day, machine, waste reason, operator and job: scrapQty and " +
      "square feet) and machines (good and scrap quantity of each machine with any booking, " +
      "for its scrap rate: scrap / (good + scrap)). A null reason means none was given. Covers " +
      "the last seven days unless from and to are given (both days included, at most 366 " +
      "days); machineCode gives one machine.",
    defaults: lastWeek,
  }),
  readTool("productionOee", {
    title: "Machine performance (OEE)",
    description:
      "One row a machine for how it ran: days worked, planned, setup, run and down hours, good " +
      "and scrap quantity, and OEE = availability x performance x quality, each a fraction (0.85 " +
      "= 85%), with plantOee for them all. performance over 1 means faster than the standard " +
      "speed. Hand work, booked without hours, is left out. Covers the last seven days unless " +
      "from and to are given (both days included, at most 366 days): the one to use for a " +
      "month or a year.",
    defaults: lastWeek,
  }),
  writeTool("planOperation", {
    title: "Plan a step on a day",
    description:
      "Puts one step of a job on a day on its own machine (operationId from getWorksOrder or " +
      "unplannedOperations), whether or not it was planned. If the machine is closed that day " +
      "it goes on its next working day, so read back plannedOn. The job's later steps that " +
      "are planned before the new day move to the next working days after it, unless their " +
      "date is locked or pushLater is false; earlier steps and other jobs stay. lock: true " +
      "stops later pushes moving this step. It does not check capacity or the due date: try " +
      "planWhatIf first. Refused on a finished step, a closed job or a step a supplier does. " +
      "To change its machine or its place in the day, use moveOperation." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("moveOperation", {
    title: "Move a step to another machine or place",
    description:
      "Moves one step to a machine, day and place in that day's run order. machineCode must be " +
      "a machine on the same planning line, one that does the same operation, or one of its " +
      "alternates (listMachines); the step then takes that machine's setup, speed and crew, " +
      "and it is refused once the step has bookings. position is 0 for first; left out, it " +
      "goes last, and the other steps on that line that day are renumbered round it. The job's " +
      "later steps are pushed as planOperation does, locked ones left alone; bringLater: true " +
      "also brings them forward to follow straight on. Try planWhatIf first." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("unplanOperation", {
    title: "Take a step off the plan",
    description:
      "Takes one step off the plan: it loses its day, run order and date lock and waits with " +
      "the unplanned steps. The job's other steps keep their days." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("replanWorksOrder", {
    title: "Re-plan a job's dates",
    description:
      "Re-plans every in-house step still to do on a job (woNo), in order. Without startOn: " +
      "back from the job's due date, as a new job is planned, never before today; use it when " +
      "the due date moved. With startOn: the first step on it (or its machine's next working " +
      "day), each later one on its machine's next working day after the step before. Steps can " +
      "move earlier as well as later. Locked " +
      "dates stay and the steps after them follow on. Other jobs stay. It does not check " +
      "capacity or the due date: compare the last step's plannedOn with the due date and say " +
      "so if it is late." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("rescheduleArrears", {
    title: "Move late steps to a day",
    description:
      "Moves steps planned before a day (before, default today) and not done onto one day " +
      "(to: before or later), each on its machine's next working day if it is closed then, " +
      "after the steps already in order there. Each job's later steps are pushed after it " +
      "unless locked; a late step itself moves even if its date is locked. Run planArrears " +
      "first and pass operationIds for the ones agreed: left out, it moves every one of them. " +
      "It does not check capacity. Answers moved, the steps as they are now, and undo, what they " +
      "were." +
      CONFIRM,
    defaults: ({ today }) => ({ before: today }),
    destructive: true,
    idempotent: true,
  }),
  writeTool("acceptPlanSuggestions", {
    title: "Plan steps on their suggested days",
    description:
      "Plans the steps in operationIds on the days RL One suggests now (show planSuggestions " +
      "first). Steps already planned, finished or no longer suggested are skipped, and nothing " +
      "already planned moves. Returns what it planned." +
      CONFIRM,
    destructive: false,
    idempotent: true,
  }),
  writeTool("updateWorksOrder", {
    title: "Change a job",
    description:
      "Changes an outstanding job (woNo): quantity, due date (dueOn), jobNotes, " +
      "specialRequirements or rush (wanted before others: shown on the plan, the tablets, the job " +
      "sheet and the delivery board, for the whole order line); only the fields sent change, and a note replaces the whole text, so " +
      "read it first and keep what should stay. A new quantity becomes the planned quantity of " +
      "every step not complete. Nothing else follows: the sales order line keeps its own " +
      "quantity and due date, board on order is not changed, and planned days stay (then use " +
      "replanWorksOrder). Refused once the job is complete or cancelled." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  readTool("listTooling", {
    title: "Find dies and plates",
    description:
      "Cutting dies and print plates: id, kind, number, description, die type or colours, " +
      "number up, maker, location, condition, the specs that use them, when last used and how many jobs " +
      "ran with them. Search by number or description, or by size (size16ths: two sizes in " +
      "sixteenths for the tool's own size or an item's inside length and width, three for an " +
      "item's length, width and depth). unusedMonths lists those no job has run with for that " +
      "long and no open order or job needs (24 is the usual keep time). Retired tools are left out unless includeRetired " +
      "is true.",
  }),
  readTool("getTooling", {
    title: "Get a die or plate",
    description: "One cutting die or print plate by its id (from listTooling).",
  }),
  readTool("listDieTypes", {
    title: "List die types",
    description:
      'The types a cutting die can be (Setup > Die types), e.g. Flatbed, 66" Rotary, Pioneer: ' +
      "each type's code (what createTooling's dieType takes), name, order, whether it is " +
      "retired (no longer picked for a die) and how many dies in use have it.",
  }),
  writeTool("createTooling", {
    title: "Add a die or plate",
    description:
      "Adds a cutting die (kind die) or print plate set (kind plate) to the tooling register. " +
      "number is the number marked on the tool (1-30 characters, unique per kind). Dies take " +
      "dieType (a die type code from listDieTypes, e.g. flatbed; not a retired one) and numberUp (blanks per sheet); plates take colours " +
      "(up to 6 ink colours). length16ths and width16ths are the sheet or plate size in " +
      "sixteenths of an inch (0 = not recorded). location is where it is kept, e.g. " +
      '"Shelf 12 B". condition is good (default), worn or damaged, with conditionNote. ' +
      "Specs name their die and plate by number, so use the number the specs use." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
  writeTool("linkToolingSpec", {
    title: "Name a die or plate on an item",
    description:
      "Names the die or plate (id, from listTooling) on an item (specNo) with linked true: the " +
      "item's current version's die reference (or print reference, for a plate) becomes the " +
      "tool's number. With linked false it clears that reference, if it names this tool." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("updateTooling", {
    title: "Change a die or plate",
    description:
      "Changes a die or plate by its id (from listTooling): only the fields sent change. Fields " +
      "as for createTooling. Renumbering it (number) does not change the specs that name the " +
      "old number. Setting a condition on a retired tool puts it back in use." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("retireTooling", {
    title: "Retire a die or plate",
    description:
      "Retires a die or plate by its id: it stays on record but is no longer in use. note says " +
      "why (worn out, scrapped, returned to the customer) and replaces its condition note. " +
      "Check first which specs use it (listTooling or getTooling): they keep naming it." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("holdWorksOrder", {
    title: "Put a job on hold",
    description:
      "Holds an open job (woNo) with a reason, so the floor can't start it. A timer already " +
      "running carries on, and the job keeps its place in the plan. Holding a held job changes " +
      "its reason." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("releaseWorksOrder", {
    title: "Take a job off hold",
    description: `Lets the floor start a held job (woNo) again.${CONFIRM}`,
    destructive: true,
    idempotent: true,
  }),
  writeTool("flagToolingRepair", {
    title: "Say a die or plate needs repair",
    description:
      "Marks a die or plate (id from listTooling) as needing repair, with note: what is wrong. " +
      "Orders, jobs and purchasing that need it then warn about it. Flagging it again changes the " +
      "note." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("markToolingRepaired", {
    title: "Say a die or plate is repaired",
    description: `Clears a die's or plate's repair flag, with how it was put right.${CONFIRM}`,
    destructive: true,
    idempotent: false,
  }),
  readTool("listFloorProblems", {
    title: "List problems from the shop floor",
    description:
      "Problems operators reported from their tablets: machine, job, kind, what they wrote, " +
      "whether the machine is stopped, how long it has waited, and who answered. Those not fixed " +
      "yet unless show is fixed (the last 30 days); woNo gives one job's, open and fixed.",
  }),
  writeTool("answerFloorProblem", {
    title: "Answer a shop floor problem",
    description:
      "Answers a problem (problemId from listFloorProblems): status seen (someone has it) or " +
      "fixed, with a short reply the tablet shows. A fixed one can't be answered again." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
];
