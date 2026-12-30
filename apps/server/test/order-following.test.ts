import { expect, layer } from "@effect/vitest";
import {
  type CustomerCode,
  FOLLOWED_LINE_DAYS,
  type IsoDate,
  RlOneRpcs,
  type Role,
  type StaffUser,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { ChangeNotices } from "../src/watching/ChangeNotices.ts";
import { as, asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

/**
 * Following orders from PO to delivery (docs/sales.md, "Following orders"): the rep someone is
 * linked to, the rep and starred filters, an order's watchers hearing of its jobs and BOLs, and
 * the lines on "Orders I'm following".
 */

const date = (iso: string) => iso as IsoDate;
/** "Today" in these tests. */
const TODAY = date("2027-06-15");
const daysBefore = (days: number) =>
  date(new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10));

const makeClient = RpcTest.makeClient(RlOneRpcs);
type Client = Effect.Success<typeof makeClient>;

/**
 * A member of staff with `roles` and a sign-in row. Purchasing opens every record followed here,
 * and nothing is ever sent to everyone who holds it: test files running at the same time tell all
 * of Sales of a customer's request, and all managers of a stopped machine or returned goods.
 */
const staff = (name: string, roles: ReadonlyArray<Role> = ["purchasing"]) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("F").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    }
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

/** Links someone to a rep code, as an admin does on Setup › Users and roles. */
const linkRep = (client: Client, user: StaffUser, repCode: string | null) =>
  client.setStaffPreferences({
    userId: user.id,
    defaultLocationCode: null,
    printImmediately: false,
    accessHours: null,
    repCode,
  });

/** A customer, with a rep when `rep` is given. */
const customerOf = (rep: string | null, name = "ZZ Followed Co") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const code = yield* fixtures.customer(zz("F"), { name });
    yield* sql`UPDATE customers SET rep_code = ${rep} WHERE code = ${code}`;
    return code as CustomerCode;
  });

/** An order for 1,000 of a new item of `customerCode`, with its line and job. */
const makeOrder = (client: Client, customerCode: string, dueOn = "2027-06-20") =>
  Effect.gen(function* () {
    const { specNo } = yield* fixtures.spec(customerCode, {
      machines: [yield* fixtures.machine()],
    });
    const { order, line } = yield* client.createOrderFromSpec({
      specNo: specNo as never,
      quantity: 1000,
      dueOn: date(dueOn),
      customerPo: "ZZ-PO-7",
    });
    return {
      orderNo: order.orderNo,
      lineId: line.id,
      partId: line.partId,
      woNo: line.worksOrderNo!,
      specNo,
    };
  });

const star = (
  client: Client,
  user: StaffUser,
  kind: "salesOrder" | "job" | "spec",
  key: string | number,
  watching = true,
) => client.setRecordWatch({ kind, key: String(key), watching }).pipe(as(user));

/**
 * What someone was told, oldest first. A customer's request goes to all staff when nobody minds the
 * account, so those other test files make at the same moment are left out.
 */
const bell = (client: Client, user: StaffUser) =>
  client.listNotifications({}).pipe(
    as(user),
    Effect.map((page) =>
      page.notifications
        .filter((n) => n.kind !== "request")
        .map((n) => `${n.kind} ${n.recordLabel}: ${n.excerpt}`)
        .reverse(),
    ),
  );

const pallet = (partId: number, quantity: number, woNo: number | null = null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO pallets (part_id, quantity, works_order_no)
               VALUES (${partId}, ${quantity}, ${woNo})`;
  }).pipe(Effect.orDie);

/** One call by `testUser` that runs `write`, as `Authentication.ts` runs it. */
const call = <E, R>(write: Effect.Effect<unknown, E, R>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const changes = yield* ChangeNotices.pipe(Effect.provide(ChangeNotices.layer));
    yield* sql`SELECT set_config('rlone.user_id', ${testUser.id}, true)`.pipe(
      Effect.andThen(write),
      Effect.andThen(changes.send(testUser)),
      sql.withTransaction,
    );
  });

/** What a driver records at the door. */
const recordDelivery = (despatchNo: number, outcome: string, at = "2027-06-10T18:00:00Z") =>
  call(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO stop_deliveries (despatch_no, outcome, receiver_name, note, captured_at,
                                     idempotency_key)
        VALUES (${despatchNo}, ${outcome}, 'ZZ Receiver', 'ZZ', ${at}::timestamptz,
                ${crypto.randomUUID()})
        ON CONFLICT (despatch_no) DO UPDATE SET outcome = EXCLUDED.outcome
      `;
    }),
  );

const ship = (
  client: Client,
  customerCode: string,
  lineId: number,
  quantity: number,
  on = "2027-06-09",
) =>
  client.createDespatch({
    customerCode: customerCode as CustomerCode,
    despatchDate: date(on),
    lines: [{ salesOrderLineId: lineId, quantity }],
  });

layer(testLayer(RpcHandlers), { timeout: 60_000 })("following orders", (it) => {
  it.effect("links someone to a rep in use, and only an admin does", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* makeClient;
      const rep = yield* fixtures.referenceCode("rep", zz("R"));
      const person = yield* staff("ZZ Rep");
      const mine = client.getMyPreferences().pipe(as(person));
      expect((yield* mine).repCode).toBeNull();
      const refused = yield* linkRep(client, person, rep).pipe(as(person), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "users.manage" });

      yield* linkRep(client, person, rep);
      expect((yield* mine).repCode).toBe(rep);
      // Saving the rest without it keeps it, though the code has since been retired.
      yield* sql`UPDATE reference_codes SET active = false WHERE kind = 'rep' AND code = ${rep}`;
      yield* client.setStaffPreferences({
        userId: person.id,
        defaultLocationCode: null,
        printImmediately: true,
        accessHours: null,
      });
      expect(yield* mine).toMatchObject({ repCode: rep, printImmediately: true });
      // Nobody new gets a retired code.
      const other = yield* staff("ZZ Other");
      const failed = yield* linkRep(client, other, rep).pipe(Effect.flip);
      expect(failed).toMatchObject({ _tag: "UnknownReference", field: "repCode" });
    }),
  );

  it.effect("narrows every list to a rep's customers, page by page, and to starred rows", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const rep = yield* fixtures.referenceCode("rep", zz("R"));
      const person = yield* staff("ZZ Rep");
      yield* linkRep(client, person, rep);
      const ours = yield* customerOf(rep);
      const theirs = yield* customerOf(null);
      const orders = [];
      for (let i = 0; i < 5; i++) orders.push(yield* makeOrder(client, ours));
      const elsewhere = yield* makeOrder(client, theirs);
      const orderNos = orders.map((o) => o.orderNo);
      const starred = [orders[1]!, orders[3]!];
      for (const { orderNo } of [...starred, elsewhere]) {
        yield* star(client, person, "salesOrder", orderNo);
      }

      /** Every row of a paged list, two at a time; no page but the last is short. */
      const walk = <Row>(
        page: (
          after: string | undefined,
        ) => Effect.Effect<
          { readonly rows: ReadonlyArray<Row>; readonly next: string | null },
          unknown
        >,
      ) =>
        Effect.gen(function* () {
          const rows: Array<Row> = [];
          let after: string | undefined;
          for (;;) {
            const { rows: some, next } = yield* page(after);
            rows.push(...some);
            if (next === null) return rows;
            expect(some).toHaveLength(2);
            after = next;
          }
        });
      type Filters = {
        readonly repCode?: string;
        readonly myCustomers?: boolean;
        readonly starredOnly?: boolean;
      };
      const numbers = (filters: Filters) => {
        const at = (after: string | undefined) => ({
          ...filters,
          limit: 2,
          ...(after ? { after } : {}),
        });
        const due = { dueFrom: date("2027-06-20"), dueTo: date("2027-06-20") };
        const orderNosOf = (rows: ReadonlyArray<{ readonly orderNo: number | null }>) =>
          [...new Set(rows.map((r) => r.orderNo))].sort((a, b) => a! - b!);
        return Effect.gen(function* () {
          const lists = [
            yield* walk((after) => client.pageSalesOrders(at(after)).pipe(as(person))),
            yield* walk((after) =>
              client.pageOrderLines({ ...at(after), ...due }).pipe(as(person)),
            ),
            yield* client.listOrderLines({ ...filters, ...due, limit: 500 }).pipe(as(person)),
            yield* walk((after) =>
              client.pageWorksOrders({ ...at(after), ...due }).pipe(as(person)),
            ),
            yield* walk((after) =>
              client
                .pageDespatchableLines({ ...at(after), ...due, includeWithoutStock: true })
                .pipe(as(person)),
            ),
            yield* client
              .deliverySchedule({ ...filters, from: due.dueFrom, to: due.dueTo })
              .pipe(as(person)),
            (yield* client
              .deliveryScheduleByDay({ ...filters, from: due.dueFrom })
              .pipe(as(person))).flatMap((d) => d.rows),
            yield* client.productionPlan({ ...filters, ...due }).pipe(as(person)),
          ];
          return lists.map(orderNosOf);
        });
      };
      const all = (expected: ReadonlyArray<number>) => Array.from({ length: 8 }, () => expected);
      expect(yield* numbers({ repCode: rep })).toEqual(all(orderNos));
      expect(yield* numbers({ myCustomers: true })).toEqual(all(orderNos));
      expect(yield* numbers({ starredOnly: true })).toEqual(
        all([...starred.map((o) => o.orderNo), elsewhere.orderNo]),
      );
      expect(yield* numbers({ starredOnly: true, repCode: rep })).toEqual(
        all(starred.map((o) => o.orderNo)),
      );

      // Someone linked to no rep has no customers of their own.
      const unlinked = yield* staff("ZZ Nobody");
      const none = yield* client.pageSalesOrders({ myCustomers: true }).pipe(as(unlinked));
      expect(none.rows).toEqual([]);
      // Whoever sees a list may narrow it, and sees no more of a customer for it.
      const floor = yield* client
        .pageDespatchableLines({ repCode: rep, includeWithoutStock: true })
        .pipe(asRoles(["shopfloor"]));
      expect(floor.rows).toHaveLength(5);
      expect(floor.rows[0]).toMatchObject({ creditStatus: null, city: "", postcode: "" });
    }),
  );

  it.effect("stars a job through its order, and a stock job by itself", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const code = yield* customerOf(null);
      const person = yield* staff("ZZ Starrer");
      const { orderNo, woNo, partId } = yield* makeOrder(client, code);
      const stockJob = yield* client.createStockWorksOrder({
        partId,
        quantity: 100,
        dueOn: date("2027-06-20"),
      });
      const stars = client.listStars().pipe(as(person));
      expect(yield* stars).toMatchObject({ orderNos: [], jobNos: [] });

      yield* star(client, person, "salesOrder", orderNo);
      yield* star(client, person, "job", stockJob.woNo);
      expect(yield* stars).toMatchObject({ orderNos: [orderNo], jobNos: [stockJob.woNo] });
      const jobs = yield* client
        .listWorksOrders({ starredOnly: true, newestFirst: true })
        .pipe(as(person));
      expect(jobs.map((j) => j.woNo).sort()).toEqual([woNo, stockJob.woNo].sort());

      // The job's own page says it is followed through its order.
      const watch = client.getRecordWatch({ kind: "job", key: String(woNo) }).pipe(as(person));
      expect(yield* watch).toMatchObject({ watching: false, throughOrderNo: orderNo });
      yield* star(client, person, "salesOrder", orderNo, false);
      expect(yield* watch).toMatchObject({ watching: false, throughOrderNo: null });
      expect((yield* stars).orderNos).toEqual([]);
      // A driver opens neither orders nor jobs.
      const driver = staffUserWithRoles(person, ["driver"]);
      expect(yield* client.listStars().pipe(as(driver))).toMatchObject({
        orderNos: [],
        jobNos: [],
      });
    }),
  );

  it.effect("tells an order's watchers of its jobs and BOLs, once a call", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* makeClient;
      const code = yield* customerOf(null, "ZZ Plant Co");
      const follower = yield* staff("ZZ Follower");
      const both = yield* staff("ZZ Both");
      const jobOnly = yield* staff("ZZ Job only");
      const { orderNo, lineId, woNo, partId } = yield* makeOrder(client, code);
      yield* star(client, follower, "salesOrder", orderNo);
      yield* star(client, both, "salesOrder", orderNo);
      yield* star(client, both, "job", woNo);
      yield* star(client, jobOnly, "job", woNo);
      const job = (status: string) =>
        call(sql`UPDATE works_orders SET status = ${status} WHERE wo_no = ${woNo}`);
      yield* job("in_progress");
      yield* job("complete");

      const order = `change Order ${orderNo} · ZZ Plant Co`;
      const told = [`${order}: Job ${woNo} started`, `${order}: Job ${woNo} completed`];
      expect(yield* bell(client, follower)).toEqual(told);
      // Watching both says it once.
      expect(yield* bell(client, both)).toEqual(told);
      expect(yield* bell(client, jobOnly)).toEqual([
        `change Job ${woNo} · ZZ Plant Co: Started`,
        `change Job ${woNo} · ZZ Plant Co: Completed`,
      ]);

      yield* pallet(partId, 1000, woNo);
      const first = yield* ship(client, code, lineId, 400);
      const last = yield* ship(client, code, lineId, 600);
      yield* recordDelivery(first.despatchNo, "short");
      yield* recordDelivery(last.despatchNo, "refused");
      yield* recordDelivery(last.despatchNo, "delivered");
      yield* client.cancelDespatch({ despatchNo: first.despatchNo, reason: "ZZ wrong truck" });
      const news = (yield* bell(client, follower)).slice(2);
      expect(news.slice(0, 5)).toEqual([
        `${order}: Shipped on BOL ${first.despatchNo}`,
        `${order}: Shipped on BOL ${last.despatchNo}. Complete: nothing left to ship`,
        `${order}: Delivered short: BOL ${first.despatchNo}`,
        `${order}: Refused at the door: BOL ${last.despatchNo}`,
        `${order}: Delivered: BOL ${last.despatchNo}`,
      ]);
      expect(news.slice(5)).toEqual([
        `${order}: BOL ${first.despatchNo} cancelled: it did not ship. Reopened`,
      ]);
      expect(yield* bell(client, jobOnly)).toHaveLength(2);

      // Whoever did it isn't told, and neither is anyone for what nobody signed in did.
      yield* sql`UPDATE works_orders SET status = 'in_progress' WHERE wo_no = ${woNo}`;
      yield* sql`UPDATE works_orders SET status = 'complete' WHERE wo_no = ${woNo}`;
      expect(yield* bell(client, follower)).toHaveLength(8);
    }),
  );

  it.effect("tells a PO's watchers, and those of the order it is for, that goods arrived", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const watcher = yield* staff("ZZ Buyer");
      const rep = yield* staff("ZZ Rep");
      const { orderNo, lineId } = yield* makeOrder(client, yield* customerOf(null));
      const other = yield* makeOrder(client, yield* customerOf(null));
      const supplierCode = yield* fixtures.supplier();
      const po = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [
          { description: "ZZ partitions", quantity: 100, price: 1, salesOrderLineId: lineId },
          { description: "ZZ tape", quantity: 10, price: 1 },
        ],
      });
      yield* client
        .setRecordWatch({ kind: "purchaseOrder", key: String(po.poNo), watching: true })
        .pipe(as(watcher));
      yield* star(client, rep, "salesOrder", orderNo);
      yield* star(client, rep, "salesOrder", other.orderNo);

      const receive = (line: number, quantity: number) =>
        client.receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: po.lines[line]!.id, quantity }],
        });
      yield* call(receive(0, 40));
      expect(yield* bell(client, watcher)).toEqual([
        expect.stringMatching(new RegExp(`^change .*${po.poNo}.*: Goods received$`)),
      ]);
      expect(yield* bell(client, rep)).toEqual([
        expect.stringMatching(new RegExp(`: Goods arrived on PO ${po.poNo}$`)),
      ]);

      // The tape is for no order: only the PO's watcher hears.
      yield* call(receive(1, 10));
      expect(yield* bell(client, watcher)).toHaveLength(2);
      expect(yield* bell(client, rep)).toHaveLength(1);

      yield* call(receive(0, 60));
      expect((yield* bell(client, watcher)).at(-1)).toMatch(/: Goods received\. Completed$/);
      expect(yield* bell(client, rep)).toHaveLength(2);
    }),
  );

  it.effect("follows a line from PO to delivery, and drops it 7 days after", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* makeClient;
      const rep = yield* fixtures.referenceCode("rep", zz("R"));
      const person = yield* staff("ZZ Follower");
      yield* linkRep(client, person, rep);
      const code = yield* customerOf(rep, "ZZ Tracked Co");
      const { orderNo, lineId, woNo, partId, specNo } = yield* makeOrder(
        client,
        code,
        daysBefore(3),
      );
      const followed = (show: "starred" | "my_customers" = "starred", asOf = TODAY) =>
        client.listFollowedLines({ asOf, show }).pipe(as(person));
      const line = followed().pipe(Effect.map(({ lines }) => lines[0]));

      // Nothing starred yet, but it is one of their customers'.
      expect(yield* followed()).toEqual({ lines: [], total: 0 });
      expect(yield* followed("my_customers")).toMatchObject({
        total: 1,
        lines: [{ orderNo, through: { order: false, jobNos: [], itemNo: null } }],
      });

      // Through its item, its job or its order: one row, and why.
      yield* star(client, person, "spec", specNo);
      yield* star(client, person, "job", woNo);
      yield* star(client, person, "salesOrder", orderNo);
      expect(yield* followed()).toMatchObject({
        total: 1,
        lines: [
          {
            orderNo,
            customerName: "ZZ Tracked Co",
            customerPo: "ZZ-PO-7",
            quantity: 1000,
            dueOn: daysBefore(3),
            late: true,
            stage: "waiting_production",
            shippedOn: null,
            through: { order: true, jobNos: [woNo], itemNo: specNo },
          },
        ],
      });
      yield* star(client, person, "salesOrder", orderNo, false);
      yield* star(client, person, "job", woNo, false);
      expect((yield* line)?.through).toEqual({ order: false, jobNos: [], itemNo: specNo });
      yield* star(client, person, "spec", specNo, false);
      expect((yield* followed()).total).toBe(0);
      yield* star(client, person, "salesOrder", orderNo);

      yield* sql`UPDATE works_orders SET status = 'in_progress' WHERE wo_no = ${woNo}`;
      expect((yield* line)?.stage).toBe("in_production");
      yield* pallet(partId, 1000, woNo);
      expect((yield* line)?.stage).toBe("ready_to_ship");
      const first = yield* ship(client, code, lineId, 400, daysBefore(6));
      yield* recordDelivery(first.despatchNo, "delivered", `${daysBefore(6)}T18:00:00Z`);
      // Delivering the first part isn't delivering the line.
      expect(yield* line).toMatchObject({
        stage: "part_shipped",
        despatchedQty: 400,
        late: true,
        deliveredOn: null,
      });
      const last = yield* ship(client, code, lineId, 600, daysBefore(5));
      expect(yield* line).toMatchObject({
        stage: "shipped",
        late: false,
        shippedOn: daysBefore(5),
        deliveredOn: null,
      });
      yield* recordDelivery(last.despatchNo, "refused", `${daysBefore(4)}T18:00:00Z`);
      expect(yield* line).toMatchObject({ stage: "shipped", deliveryProblem: "refused" });
      yield* recordDelivery(last.despatchNo, "short");
      expect(yield* line).toMatchObject({
        stage: "delivered",
        deliveredOn: daysBefore(4),
        deliveryProblem: "short",
      });

      // Delivered four days before TODAY: it stays until the seventh day.
      const on = (days: number) =>
        date(
          new Date(Date.parse(`${daysBefore(4)}T00:00:00Z`) + days * 86_400_000)
            .toISOString()
            .slice(0, 10),
        );
      for (const show of ["starred", "my_customers"] as const) {
        expect((yield* followed(show, on(FOLLOWED_LINE_DAYS))).total).toBe(1);
        expect((yield* followed(show, on(FOLLOWED_LINE_DAYS + 1))).total).toBe(0);
      }
      // With nothing recorded at the door, it goes a week after it shipped.
      yield* sql`DELETE FROM stop_deliveries WHERE despatch_no = ${last.despatchNo}`;
      expect((yield* followed("starred", on(FOLLOWED_LINE_DAYS - 1))).lines[0]?.stage).toBe(
        "shipped",
      );
      expect((yield* followed("starred", on(FOLLOWED_LINE_DAYS))).total).toBe(0);
    }),
  );

  it.effect("lists the most urgent first, and counts the rest", () =>
    Effect.gen(function* () {
      const client = yield* makeClient;
      const rep = yield* fixtures.referenceCode("rep", zz("R"));
      const person = yield* staff("ZZ Rep");
      yield* linkRep(client, person, rep);
      const code = yield* customerOf(rep);
      const later = yield* makeOrder(client, code, "2027-07-20");
      const sooner = yield* makeOrder(client, code, "2027-06-18");
      const shipped = yield* makeOrder(client, code, "2027-06-01");
      yield* pallet(shipped.partId, 1000);
      yield* ship(client, code, shipped.lineId, 1000, daysBefore(1));
      const list = yield* client
        .listFollowedLines({ asOf: TODAY, show: "my_customers", limit: 2 })
        .pipe(as(person));
      expect(list.total).toBe(3);
      expect(list.lines.map((l) => l.orderNo)).toEqual([sooner.orderNo, later.orderNo]);
      const refused = yield* client
        .listFollowedLines({ asOf: TODAY, show: "starred" })
        .pipe(asRoles(["driver"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "orders.view" });
    }),
  );

  it.effect("tells whoever asked for a sample that it is made", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* makeClient;
      const name = zz("Asker ");
      const asker = yield* staff(name);
      const watcher = yield* staff("ZZ Watcher");
      const code = yield* customerOf(null);
      const { specNo } = yield* fixtures.spec(code, { status: "pending" });
      yield* star(client, watcher, "spec", specNo);
      /** Asks for a sample and gives it a job, returning the job. */
      const request = (requestedBy: string) =>
        Effect.gen(function* () {
          const sample = yield* client.createSpecSample({ specNo: specNo as never, requestedBy });
          const { partId } = yield* makeOrder(client, code);
          const [job] = yield* sql<{ woNo: number }>`
            INSERT INTO works_orders (wo_no, part_id, quantity, due_on, spec_sample_id, status)
            VALUES (next_number('job'), ${partId}, 5, '2027-06-20', ${sample.id}, 'in_progress')
            RETURNING wo_no AS "woNo"
          `;
          return job!.woNo;
        });
      const finish = (woNo: number) =>
        call(sql`UPDATE works_orders SET status = 'complete' WHERE wo_no = ${woNo}`);

      /** Their notices of a sample made: other test files' notices to all staff come here too. */
      const samples = (person: Parameters<typeof bell>[1]) =>
        bell(client, person).pipe(
          Effect.map((notices) => notices.filter((n) => n.includes("Sample made on job"))),
        );

      const mine = yield* request(name);
      yield* finish(mine);
      const notice = expect.stringContaining(`Sample made on job ${mine}`);
      expect(yield* samples(asker)).toEqual([notice]);
      expect(yield* samples(watcher)).toEqual([notice]);

      // One a customer asked for names nobody here: only the item's watchers hear.
      yield* finish(yield* request("ZZ Somebody Else"));
      expect(yield* samples(asker)).toHaveLength(1);
      expect(yield* samples(watcher)).toHaveLength(2);
    }),
  );

  it.effect("watches new orders of a rep's customers, only if they asked", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* makeClient;
      const rep = yield* fixtures.referenceCode("rep", zz("R"));
      const person = yield* staff("ZZ Rep");
      yield* linkRep(client, person, rep);
      const ours = yield* customerOf(rep);
      const theirs = yield* customerOf(null);
      const stars = client.listStars().pipe(
        as(person),
        Effect.map((s) => s.orderNos),
      );
      yield* makeOrder(client, ours);
      expect(yield* stars).toEqual([]);

      yield* client.setNotificationSettings({ autoWatchCustomers: true }).pipe(as(person));
      const { orderNo } = yield* makeOrder(client, ours);
      yield* makeOrder(client, theirs);
      expect(yield* stars).toEqual([orderNo]);

      // Stopping sticks, and what the importer and the seed bring in watches nothing.
      yield* star(client, person, "salesOrder", orderNo, false);
      const insert = (brief: boolean) =>
        Effect.gen(function* () {
          if (brief) {
            yield* sql`SELECT set_config('rlone.user_id', ${testUser.id}, true),
                              set_config('rlone.history_brief', 'on', true)`;
          }
          yield* sql`INSERT INTO sales_orders (order_no, customer_code)
                     VALUES (next_number('sales_order'), ${ours})`;
        }).pipe(sql.withTransaction);
      yield* insert(false);
      yield* insert(true);
      expect(yield* stars).toEqual([]);

      // Linked to no rep any more, they hear of no new ones.
      yield* linkRep(client, person, null);
      yield* makeOrder(client, ours);
      expect(yield* stars).toEqual([]);
    }),
  );
});
