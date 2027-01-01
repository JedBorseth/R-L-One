import type { TripBoard } from "@rl-one/domain";
import { addDays } from "../../../lib/format.ts";
import { CONFIRM, type McpTool, PAGE, readTool, type ToolCaller, writeTool } from "../tool.ts";

/** Today and the seven days after it. */
const nextWeek = ({ today }: ToolCaller) => ({
  from: today,
  to: addDays(today, 7),
});

/** The most BOLs waiting for a trip `getTripBoard` gives: busy days have over a thousand. */
const WAITING_MOST = 50;

/** The trip board with its first BOLs waiting, and how many more there are. */
export const trimTripBoard = (board: typeof TripBoard.Encoded) => {
  const more = board.waiting.length - WAITING_MOST;
  return more <= 0
    ? board
    : {
        ...board,
        waiting: board.waiting.slice(0, WAITING_MOST),
        waitingTotal: board.waiting.length,
        waitingNote:
          `Only the first ${WAITING_MOST} of ${board.waiting.length} BOLs waiting for a trip ` +
          `are here; ${more} more are left out. Count from waitingTotal, and find the others ` +
          "with listDespatches (deliveryMethod own_truck).",
      };
};

/** What is due out, delivery and collection trips, despatch notes and customer returns. */
export const DESPATCH_TOOLS: ReadonlyArray<McpTool> = [
  readTool("deliverySchedule", {
    title: "Deliveries due, and at risk",
    description:
      "Goods still to deliver on open orders, by due date (from and to inclusive, 92 days at " +
      "most; today to 7 days on if left out), each with its stock, job (lastMachine is how far " +
      "it has got, board where its board is) and trip. For deliveries at risk pass " +
      "stock: \"insufficient\" (covered false: the pallets of the line's job plus the item's " +
      "unallocated pallets left by its orders due earlier are fewer than the whole " +
      'line still owes) or planned: "unplanned" (on no trip). Only deliveryMethod own_truck ' +
      "needs a trip: for carrier and pickup, unplanned is not a problem. A line its supplier " +
      "delivers direct needs no stock or trip either, but only listDespatchableLines marks it " +
      "(dropShipPoNo). late means the due date has passed, or stock is short and the job's last " +
      "unfinished operation is planned after the due date; a tripDate after dueOn is not " +
      "counted, so compare them. overdue: true adds what was due before from and has not shipped. There is " +
      "no limit to pass: if the result is too large, use fewer days or a filter. A line with " +
      "call-offs has a row per instalment (callOffSeq).",
    defaults: nextWeek,
  }),
  readTool("listDespatchableLines", {
    title: "Order lines ready to ship",
    description:
      "Open order lines with finished stock on pallets that could ship now, earliest due first: " +
      "quantity outstanding, stock held for the job (allocatedStock) and the item's free stock, " +
      "readyQty (what of it is ready once lines due first have theirs: add this up, never " +
      "freeStock, which every line of the item repeats), deliver-to, " +
      "credit status (an on_stop account ships only with a credit override) and trip. Some stock " +
      "is enough to be listed, so compare readyQty with outstanding. includeWithoutStock: true adds lines with " +
      "none. onDraft: true with includeWithoutStock: true gives what is on a draft BOL " +
      "(draftNo) prepared but not yet confirmed. Filter by customerCode, dueFrom, dueTo or " +
      "tripNo. It is where the salesOrderLineId and callOffId for rescheduleDeliveries come " +
      "from; for what is at risk use deliverySchedule.",
    defaults: { limit: PAGE },
  }),
  readTool("getTripBoard", {
    title: "A day's delivery trips",
    description:
      "One day's delivery trips (today if date is left out) with truck, driver, stops in driving " +
      "order, planned order lines and load, plus waiting: that day's BOLs going on our " +
      "own truck that are on no trip yet, the first 50 (waitingNote says how many more there " +
      "are, and waitingTotal how many in all). Answers what is going out today and what still needs a " +
      "truck. A trip is over its truck when spotsUsed is more than floorSpots x stackHigh, or " +
      "weightLb more than maxWeightLb (weightEstimated: some of it is worked out from the board, " +
      "not weighed; stopsWithoutWeight and linesWithoutWeight count as nothing). Times are " +
      "estimates; lateMinutes is how far a stop misses the customer's delivery window. Trips to " +
      "fetch goods from suppliers are in listCollectionTrips.",
    defaults: ({ today }) => ({ date: today }),
    trim: trimTripBoard,
  }),
  readTool("listTrips", {
    title: "Find delivery trips",
    description:
      "Delivery trips across days, each in full as getTripBoard gives them. status is " +
      'outstanding (planned or out, the default), planned, "dispatched" (out) or done. Filter by ' +
      "trip date (from, to), truckCode or driverCode (codes from listTrucks and listDrivers). " +
      "It has no limit: give a short date range, above all for done trips.",
    defaults: { status: "outstanding" },
  }),
  readTool("getTrip", {
    title: "Get a delivery trip",
    description:
      "One delivery trip by number (RT-105 is tripNo 105): truck, driver, status, load, stops in " +
      "driving order with address, estimated arrival, call-ahead and how the delivery went " +
      "(delivered, short, damaged, refused), and the order lines planned on it that have not " +
      "shipped. Collection trips share the RT numbers but are not found here: use " +
      "listCollectionTrips.",
  }),
  readTool("listCollectionTrips", {
    title: "Find collection trips",
    description:
      "Trips of our trucks to fetch goods from suppliers, latest first: truck, driver, date and " +
      "the purchase order lines to collect, with supplier, quantity and collection status " +
      "(on_order, ready, collected, late: set by hand, or by collecting). status is outstanding " +
      '(planned or out, the default), planned, "dispatched" (out) or done; filter by from, to, ' +
      "truckCode or driverCode. It has no limit, so give done trips a short date range.",
    defaults: { status: "outstanding" },
  }),
  readTool("listDespatches", {
    title: "Find BOLs",
    description:
      "BOLs, newest first, 500 at most: BOL number (despatchNo), customer, date, how it " +
      "went, quantity, weight in lb, invoice and when the proof of delivery was uploaded. Filter " +
      "by customerCode, orderNo, dates (from, to), status (confirmed, cancelled) or " +
      "deliveryMethod (own_truck, carrier, pickup). missingProof: true gives confirmed ones with " +
      "no signed proof of delivery; give from as well, since old ones may never have had one. " +
      "For items shipped and whether they went late use listDespatchHistory.",
    defaults: { limit: PAGE },
  }),
  readTool("getDespatch", {
    title: "Get a BOL",
    description:
      "One BOL by its BOL number: addresses, delivery terms, carrier (and its PRO number), the " +
      "orders' special instructions, lines with order, customer PO, quantity, pallets, what of " +
      "the line shipped before it and what is to follow, freight, invoice, the driver's record of the delivery " +
      "and whether a signed proof of delivery is on file.",
  }),
  readTool("listDespatchHistory", {
    title: "What shipped, and was it on time",
    description:
      "Shipped lines, newest first: item, order, customer PO, quantity, value, due date and " +
      "timing (early, on_time, late or not_delivered: the day the customer took it, else the ship " +
      "date, against the due date as it stands now; a refused load is never on time) " +
      "with daysLate. lateOnly: true gives only the late ones. Filter by customerCode, orderNo, " +
      "dates (from, to), styleNo or boughtInOnly; cancelled shipments are left out unless " +
      "includeCancelled. Rows stop at limit (50): raise it, or use a shorter range, before " +
      "counting anything from them.",
    defaults: { limit: PAGE },
  }),
  readTool("listCustomerReturns", {
    title: "Find customer returns",
    description:
      "Goods customers sent back, newest first: the BOL and invoice, reason (damaged, " +
      "wrong_item, quality, over_delivered, not_ordered, other), each line's quantity and whether " +
      "it was restocked or scrapped, and its credit note. credited: false gives returns not yet " +
      "credited. One with cancelledAt set was recorded by mistake and undone: leave it out of " +
      "any count. Filter by customerCode, orderNo, despatchNo or dates (returnedFrom, returnedTo).",
    defaults: { limit: PAGE },
  }),
  readTool("getCustomerReturn", {
    title: "Get a customer return",
    description:
      "One customer return by its number: BOL, reason, notes, each line with its quantity, " +
      "whether it was restocked or scrapped and the pallet it went on, and its credit note.",
  }),
  readTool("listTrucks", {
    title: "List trucks",
    description:
      "Our trucks: code, name, pallet floor spots, how high pallets stack, maximum load in lb, " +
      "tail lift, whether it is a short vehicle, and its usual driver. createTrip and updateTrip " +
      "take the code. Retired trucks are left out unless includeInactive is true.",
  }),
  readTool("listDrivers", {
    title: "List drivers",
    description:
      "Our drivers: code, name, mobile and work email. createTrip and updateTrip take the code. " +
      "Retired drivers are left out unless includeInactive is true.",
  }),
  writeTool("rescheduleDeliveries", {
    title: "Move delivery due dates",
    description:
      "Moves order lines or call-off instalments to one new due date (dueOn). Each target is a " +
      "salesOrderLineId, with the callOffId when the row is an instalment, both from " +
      "listDespatchableLines (includeWithoutStock: true lists lines not made yet): without " +
      "callOffId the line's own date moves and its instalments stay. An order line's job gets the " +
      "same due date unless it is finished or cancelled, but the days its operations are planned " +
      "on stay as they are; moving an instalment leaves the line and job dates alone. A trip the " +
      "line is planned on does not move either. Nothing is sent to the customer, but an " +
      "order-status link they have shows the new date. If any line is no longer open, none move. " +
      "When a date moves later, ask why and send reason: customer (they asked) and correction " +
      "(the date was wrong) make the new date the promise; board, machine, capacity, tooling, " +
      "outwork and other keep the day first promised for the on-time figures. customerTold says the customer " +
      "knows; note is what happened. Staff who can't edit orders must always send a reason." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("planOrderLines", {
    title: "Put order lines on a trip",
    description:
      "Plans open order lines that have not shipped onto a planned delivery trip, so its load " +
      "and pick list count them: the whole of what each line still owes. salesOrderLineIds come " +
      "from deliverySchedule or listDespatchableLines, tripNo from getTripBoard, listTrips or " +
      "createTrip. A line on another planned trip moves to this one; tripNo null takes the lines " +
      "off their trip. It ships nothing and does not check the load: read the trip again " +
      "with getTrip and say if it is over its truck or has restrictionProblems. Goods already on " +
      "a BOL go on with setTripStops instead." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("createTrip", {
    title: "Start a delivery trip",
    description:
      "Adds a planned delivery trip on tripDate for a truck (truckCode from listTrucks). Left " +
      "out, driverCode is the truck's usual driver and departAt (HH:MM, 24-hour) the first " +
      "departure in the trip settings. despatchNos puts confirmed BOLs on it in " +
      "driving order: each must go on our own truck and be on no trip (waiting in getTripBoard). " +
      "Order lines not shipped yet go on afterwards with planOrderLines. Look at getTripBoard for " +
      "that day first: nothing stops a second trip on the same truck, or an overloaded one." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
  writeTool("updateTrip", {
    title: "Change a delivery trip",
    description:
      "Changes a planned trip's truck, driver, departure time (departAt, HH:MM) or notes; what is " +
      "left out stays. driverCode null means no driver yet, departAt null the first departure in " +
      "the trip settings. Changing the truck does not change the driver. A trip that has left is " +
      "refused, and its date can't be changed here." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("setTripStops", {
    title: "Set a trip's stops",
    description:
      "Replaces a planned trip's stops with the BOLs given, in driving order. Read the " +
      "trip first (getTrip) and send every stop it should keep: one left out comes off and waits " +
      "for a trip. Each must be a confirmed BOL on our own truck and on no other trip. " +
      "spots is the floor spots a stop takes: leave it out to keep what it has, null to go back " +
      "to its pallet count. Order lines planned on the trip are not touched." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("moveTripStop", {
    title: "Move a shipped BOL to another trip",
    description:
      "Puts a BOL that has shipped and is not delivered on another planned trip, as its last " +
      "stop, taking it off the planned trip it is on; tripNo null only takes it off. Use it for a " +
      "BOL waiting in getTripBoard (offTripNo is the trip it was taken off) or one on the wrong " +
      "trip or day: the BOL, its ship date and its invoice stay as they are. Trips that have left " +
      "are refused. It does not check the load: read the trip again with getTrip." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("setStopCalled", {
    title: "Tick a call-ahead",
    description:
      "Records that someone rang the customer before a delivery (called true), or clears it " +
      "(false), for one BOL on a trip. It only records it: RL One does not ring or " +
      "message anyone. Stops that ask for a call have callAhead true and a callAheadNote in " +
      "getTripBoard; calledAt is null until it is ticked." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
  writeTool("recordCustomerReturn", {
    title: "Record goods sent back",
    description:
      "Records goods a customer sent back against a BOL (despatchNo). Read it with getDespatch " +
      "first: each line is a despatchLineId from its lines, a quantity, no more than is left of " +
      "it to return, and disposition: restock puts it on a new pallet (in locationCode, else the " +
      "warehouse), scrap writes it off as a loss. reason is damaged, wrong_item, quality, " +
      "over_delivered, not_ordered or other. reopenLines true takes it off what the order " +
      "shipped, so it ships again; leave it out when the customer is to be credited. It moves " +
      "stock, so record only what has really come back. The credit note is raised in RL One." +
      CONFIRM,
    destructive: false,
    idempotent: false,
  }),
  writeTool("setReadyForPickup", {
    title: "Say a pickup is ready",
    description:
      "Marks a BOL the customer collects as packed and waiting (ready true), or not after all " +
      "(false). The first time, the customer's rep, whoever entered its orders and its watchers " +
      "are notified. The customer is told nothing: someone still has to." +
      CONFIRM,
    destructive: false,
    idempotent: true,
  }),
];
