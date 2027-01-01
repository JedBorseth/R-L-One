import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  IsoDate,
  RlOneRpcs,
  type StockBoardLine,
  stockBoardLevel,
  type WorkQueues,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { addDays } from "../src/production/Calendar.ts";
import { Sequences } from "../src/shared/index.ts";
import { fixtures, inSnapshot, testLayer, testUser, zz } from "./support.ts";

/**
 * Every number on the dashboard opens the list it counts (`queues` in
 * apps/web/src/components/dashboard/work-queues.tsx): 0 on the tile and seven in the list is a
 * morning spent looking for the seven. `listed` asks for each list as the screen the tile opens
 * does, and a tile with no list here doesn't compile.
 */

const today = businessDate();
const yesterday = addDays(today, -1);
const makeClient = RpcTest.makeClient(RlOneRpcs);
type Client = Effect.Success<typeof makeClient>;

interface Page<A> {
  readonly rows: ReadonlyArray<A>;
  readonly next: string | null;
}

/** Every row of a list that comes a page at a time. */
const whole = <A, E, R>(
  page: (at: { readonly after?: string; readonly limit: number }) => Effect.Effect<Page<A>, E, R>,
) =>
  Effect.gen(function* () {
    const all: Array<A> = [];
    let after: string | null = null;
    do {
      const got: Page<A> = yield* page({ ...(after === null ? {} : { after }), limit: 100 });
      all.push(...got.rows);
      after = got.next;
    } while (after !== null);
    return all;
  });

/** How many rows such a list has. */
const pages = <E, R>(
  page: (at: {
    readonly after?: string;
    readonly limit: number;
  }) => Effect.Effect<Page<unknown>, E, R>,
) => Effect.map(whole(page), (all) => all.length);

const rows = <E, R>(list: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  Effect.map(list, (all) => all.length);

const needsReorder = (b: StockBoardLine) => stockBoardLevel(b) !== "ok";

const listed = (c: Client) =>
  ({
    floorProblemsOpen: rows(c.listFloorProblems({ show: "open" })),
    customerRequests: pages((at) => c.pageCustomerRequests({ status: "new", ...at })),
    quoteRequestsToPrice: pages((at) => c.pageQuoteRequests({ status: "open", ...at })),
    quoteRequestsLate: pages((at) =>
      c.pageQuoteRequests({ status: "open", dueBefore: today, ...at }),
    ),
    quotesToApprove: pages((at) => c.pageQuotes({ awaitingMyApproval: true, ...at })),
    quotesToConvert: pages((at) => c.pageQuotes({ awaitingConversion: true, ...at })),
    quotesAwaitingReply: pages((at) => c.pageQuotes({ status: "sent", ...at })),
    specsToApprove: pages((at) => c.pageSpecs({ statuses: ["pending", "unapproved"], ...at })),
    ordersToAcknowledge: pages((at) => c.pageSalesOrders({ awaitingAcknowledgement: true, ...at })),
    ordersToPrepay: pages((at) =>
      c.pageSalesOrders({ status: "open", priceFlags: ["unpaid"], ...at }),
    ),
    // Jobs, not their boards: a kit's job can need several. Those whose item names no board are
    // in a section of their own there, as nothing can be proposed for them.
    jobsNeedingBoard: Effect.map(
      c.listJobBoardProposals({}),
      (all) => new Set(all.map((proposal) => proposal.worksOrderNo)).size,
    ),
    boardDecisionsAwaiting: rows(c.listBoardDecisions({ status: "awaiting_decision" })),
    boardDecisionsToProcess: rows(c.listBoardDecisions({ status: "decided" })),
    boardDecisionsReturned: rows(c.listBoardDecisions({ status: "returned" })),
    boughtInToOrder: rows(c.listBoughtInLinesToOrder({})),
    stockBoardToReorder: Effect.map(c.listStockBoard({}), (all) => all.filter(needsReorder).length),
    rollStockToOrder: Effect.map(c.rollStockToOrder({}), (all) =>
      all.reduce((sum, p) => sum + p.shortWidths, 0),
    ),
    inkToOrder: Effect.map(
      c.inkToOrder(),
      (all) => all.flatMap((p) => p.lines).filter((l) => l.shortForJobs).length,
    ),
    inkBelowMinimum: Effect.map(
      c.inkToOrder(),
      (all) => all.flatMap((p) => p.lines).filter((l) => l.belowMin).length,
    ),
    stockBoardOrdersToPrint: rows(c.listBoardOrdersToPrint({ kind: "stock", printed: false })),
    jobBoardOrdersToPrint: rows(c.listBoardOrdersToPrint({ kind: "job", printed: false })),
    latePurchaseOrderLines: pages((at) =>
      c.pagePurchaseOrderLines({ outstandingOnly: true, expectedTo: yesterday, ...at }),
    ),
    boardToIssue: pages((at) => c.pagePallets({ boardToIssue: true, ...at })),
    jobsToBookToStock: pages((at) => c.pageWorksOrders({ toBookToStock: true, ...at })),
    // Those with stock left for them: Shipping lists the ones whose stock is promised too.
    linesReadyToShip: pages((at) =>
      Effect.map(c.pageDespatchableLines(at), ({ rows, next }) => ({
        rows: rows.filter((r) => r.readyQty > 0),
        next,
      })),
    ),
    despatchesMissingProof: pages((at) => c.pageDespatches({ missingProof: true, ...at })),
    deliveriesWithProblem: pages((at) => c.pageDespatches({ openProblem: true, ...at })),
    pickupsWaiting: pages((at) => c.pageDespatches({ readyForPickup: true, ...at })),
    returnsToCredit: pages((at) => c.pageCustomerReturns({ credited: false, ...at })),
    palletsToCredit: pages((at) => c.pagePalletCollections({ waiting: true, ...at })),
    myCrmTasksDue: pages((at) =>
      c.pageCrmTasks({
        assignedTo: testUser.email,
        status: "open",
        dueOnOrBefore: today,
        ...at,
      }),
    ),
    samplesToMake: pages((at) =>
      c.pageSpecSamples({ status: "pending", making: "to_make", ...at }),
    ),
    samplesToSend: pages((at) => c.pageSpecSamples({ status: "pending", making: "made", ...at })),
    samplesAwaitingReply: pages((at) =>
      c.pageSpecSamples({ status: "pending", making: "sent", ...at }),
    ),
    planArrears: rows(c.planArrears({ before: today })),
    jobsWithoutRoute: rows(c.listJobsWithoutRoute({})),
    goodsDueToday: Effect.map(
      c.listExpectedDeliveries({}),
      (all) => all.filter((d) => d.etaOn === today).length,
    ),
    supplierFollowUps: pages((at) => c.pagePurchaseFollowUps({ openOnly: true, ...at })),
    tripsToday: Effect.map(
      c.getTripBoard({ date: today }),
      (b) => b.trips.filter((t) => t.status !== "done").length,
    ),
    invoicesToIssue: pages((at) => c.pageInvoices({ status: "pending", ...at })),
    invoicesToPost: pages((at) => c.pageInvoices({ status: "issued", ...at })),
    billedNotShipped: rows(c.listBilledNotShipped()),
    supplierInvoicesToPost: pages((at) => c.pagePurchaseInvoices({ status: "entered", ...at })),
    toolingToOrder: rows(c.listToolingNeeds({ state: "to_order" })),
    toolingPosNotSent: pages((at) =>
      c.pagePurchaseOrders({
        types: ["tooling"],
        statuses: ["open", "part_received"],
        sendStates: ["not_sent"],
        ...at,
      }),
    ),
    toolingToRepair: rows(c.listToolingRepairs({})),
    sundryPosNotSent: pages((at) =>
      c.pagePurchaseOrders({
        types: ["sundry"],
        statuses: ["open", "part_received"],
        sendStates: ["not_sent"],
        ...at,
      }),
    ),
  }) satisfies Record<keyof WorkQueues, Effect.Effect<number, unknown, unknown>>;

/** An open order line of 1000, in two call-offs when asked, and its job with one step. */
const orderWithJob = (options: { readonly callOffs?: boolean } = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const sequences = yield* Sequences;
    const customerCode = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const machine = yield* fixtures.machine();
    const orderNo = yield* sequences.next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, ${zz("PO")})
    `;
    const [line] = yield* sql<{ id: number }>`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1000, 1, 'EAC', ${addDays(today, 30)}::date)
      RETURNING id
    `;
    if (options.callOffs) {
      for (const [seq, dueOn] of [
        [1, yesterday],
        [2, addDays(today, 30)],
      ] as const) {
        yield* sql`
          INSERT INTO sales_order_call_offs (sales_order_line_id, seq, quantity, due_on)
          VALUES (${line!.id}, ${seq}, 500, ${dueOn})
        `;
      }
    }
    const woNo = yield* sequences.next("job");
    yield* sql`
      INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
      VALUES (${woNo}, ${line!.id}, ${partId}, 1000, ${addDays(today, 30)})
    `;
    yield* sql`
      INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty)
      VALUES (${woNo}, 1, ${machine}, 1000)
    `;
    return { woNo, partId };
  }).pipe(Effect.orDie);

layer(testLayer(RpcHandlers), { timeout: "60 seconds" })("dashboard numbers", (it) => {
  it.effect(
    "open the list they count",
    () =>
      inSnapshot(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const c = yield* makeClient;
          const before = yield* c.workQueues({ asOf: today });

          // Still running, some made and none booked; and finished with nothing ever counted.
          const running = yield* orderWithJob();
          yield* sql`UPDATE job_operations SET booked_qty = 200 WHERE wo_no = ${running.woNo}`;
          yield* sql`UPDATE works_orders SET status = 'in_progress' WHERE wo_no = ${running.woNo}`;
          const finished = yield* orderWithJob();
          yield* sql`UPDATE works_orders SET status = 'complete' WHERE wo_no = ${finished.woNo}`;
          // One line in two call-offs, with stock: two deliveries to ship. Its job is late, needed
          // for the first of them.
          const calledOff = yield* orderWithJob({ callOffs: true });
          yield* sql`
            INSERT INTO pallets (part_id, quantity) VALUES (${calledOff.partId}, 1000)
          `;
          // Another line wants the same stock, and is due after they have taken it all.
          yield* sql`
            INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                           price_unit_code, due_on)
            SELECT l.order_no, 2, l.part_id, 'sales_only', 100, 1, 'EAC', ${addDays(today, 60)}::date
            FROM sales_order_lines l WHERE l.part_id = ${calledOff.partId}
          `;

          const tiles = yield* c.workQueues({ asOf: today });
          expect(tiles.jobsToBookToStock).toBe(before.jobsToBookToStock! + 2);
          expect(tiles.linesReadyToShip).toBe(before.linesReadyToShip! + 2);

          const counted: Record<string, number | null> = {};
          for (const [key, list] of Object.entries(listed(c))) counted[key] = yield* list;
          expect(tiles).toEqual(counted);

          const { lateJobs, lateLines } = yield* c.dashboardSummary({ asOf: today });
          expect(
            yield* pages((at) =>
              c.pageWorksOrders({ outstandingOnly: true, lateOn: today, ...at }),
            ),
          ).toBe(lateJobs.count);
          expect(
            yield* pages((at) =>
              c.pageOrderLines({ outstandingOnly: true, dueTo: yesterday, ...at }),
            ),
          ).toBe(lateLines.count);
          expect((yield* c.worksOrderCounts({ asOf: today })).late).toBe(lateJobs.count);

          // The Order schedule's value of the late lines is what is still to ship of them.
          yield* sql`
            UPDATE sales_order_lines SET due_on = ${yesterday}, despatched_qty = 40
            WHERE part_id = ${calledOff.partId} AND line_no = 2
          `;
          const { overdueLines } = yield* c.orderBookSummary({ asOf: today, months: 1 });
          const late = yield* whole((at) =>
            c.pageOrderLines({ outstandingOnly: true, dueTo: yesterday, ...at }),
          );
          expect(late.find((l) => l.despatchedQty === 40)?.outstandingValue).toBe(60);
          expect(overdueLines.count).toBe(late.length);

          // Quotes won this week and month, by the day the customer accepted, not the quote's.
          // A name of its own: its quotes take letters from it, and the snapshot can't see the ones
          // another file's "Test Customer" takes meanwhile.
          const customerCode = yield* fixtures.customer(zz("C"), { name: "Quilted Vellum Jars" });
          for (const decidedOn of [today, addDays(today, -40)]) {
            const { quoteNo } = yield* c.createQuote({
              quoteType: "partition",
              customerCode,
              title: "ZZ partition",
            });
            yield* sql`
              UPDATE quotes SET status = 'won', decided_at = ${decidedOn}::date + time '10:00'
              WHERE quote_no = ${quoteNo}
            `;
          }
          const { quotesWon } = yield* c.morningNumbers({ asOf: today });
          for (const { from, count } of [quotesWon!.week, quotesWon!.month]) {
            expect(count).toBeGreaterThan(0);
            expect(
              yield* pages((at) =>
                c.pageQuotes({ status: "won", wonFrom: from, wonTo: today, ...at }),
              ),
            ).toBe(count);
          }

          // Orders taken, with one cancelled and one all shipped today: the list leaves out the same.
          const placed: Record<string, number> = {};
          for (const status of ["cancelled", "complete"]) {
            const orderNo = yield* (yield* Sequences).next("sales_order");
            placed[status] = orderNo;
            yield* sql`
              INSERT INTO sales_orders (order_no, customer_code, order_date, status)
              VALUES (${orderNo}, ${customerCode}, ${today}::date, ${status})
            `;
          }
          const { ordersTaken } = yield* c.dashboardSummary({ asOf: today });
          const { months } = yield* c.orderBookSummary({ asOf: today, months: 1 });
          const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
          const first = Schema.decodeUnknownSync(IsoDate)(`${today.slice(0, 8)}01`);
          for (const { fromDate, count } of [
            { fromDate: today, count: ordersTaken.today.count },
            { fromDate: monday, count: ordersTaken.week.count },
            { fromDate: first, count: ordersTaken.month.count },
            { fromDate: first, count: months.at(-1)!.orders },
          ]) {
            const taken = yield* whole((at) =>
              c.pageSalesOrders({ taken: true, fromDate, toDate: today, ...at }),
            );
            expect([fromDate, taken.length]).toEqual([fromDate, count]);
            const nos = taken.map((o) => o.orderNo);
            expect(nos).toContain(placed.complete);
            expect(nos).not.toContain(placed.cancelled);
          }

          const { stages } = yield* c.ordersByStage({});
          for (const { stage, orders } of stages) {
            const inStage = yield* pages((at) =>
              c.pageSalesOrders({ status: "open", stages: [stage], ...at }),
            );
            expect([stage, inStage]).toEqual([stage, orders]);
          }
        }),
      ),
    60_000,
  );
});
