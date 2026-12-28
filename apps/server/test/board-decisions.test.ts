import { expect, layer } from "@effect/vitest";
import {
  BoardDecisionRpcs,
  businessDate,
  ProductionRpcs,
  PurchasingRpcs,
  QueueRpcs,
  type Role,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { BoardDecisionHandlers } from "../src/purchasing/boardDecisionHandlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { as, asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Board sourcing decisions (BoardDecision.ts): the office sends a job, the decider chooses
 * stock sheets or an order (or sends it back), and the office processes it.
 */

const TestLive = testLayer(
  Layer.mergeAll(BoardDecisionHandlers, PurchasingHandlers, ProductionHandlers, QueueHandlers),
);

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/**
 * A board grade one supplier sells at $100/MSF, an open job of 700 on it (blank 18 5/16" x
 * 46", two out across a 37 5/8" x 46" sheet: 350 sheets), and a 48" x 96" stock sheet of the
 * grade (4 up) with 500 free sheets.
 */
const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const supplier = yield* fixtures.supplier();
  const materialId = yield* firstId(sql`
    INSERT INTO materials (grade, flute_code, description)
    VALUES (${`${zz("G")} ECT 32 C`}, NULL, 'Test board') RETURNING id
  `);
  const supplierMaterialId = yield* firstId(sql`
    INSERT INTO supplier_materials (material_id, supplier_code)
    VALUES (${materialId}, ${supplier}) RETURNING id
  `);
  yield* sql`
    INSERT INTO supplier_material_price_bands
      (supplier_material_id, band_no, from_ft2, to_ft2, price_per_msf)
    VALUES (${supplierMaterialId}, 1, 0, 99999, 100)
  `.pipe(Effect.orDie);
  const customerCode = yield* fixtures.customer();
  const { specVersionId } = yield* fixtures.spec(customerCode);
  yield* sql`
    UPDATE spec_versions
    SET supplier_material_id = ${supplierMaterialId}, number_out_deckle = 2,
        trim_deckle_16ths = 16, blank_width_16ths = 293
    WHERE id = ${specVersionId}
  `.pipe(Effect.orDie);
  const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
  const woNo = yield* firstId(sql`
    INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
    VALUES (next_number('sales_order'), ${partId}, 700, current_date + 14)
    RETURNING wo_no AS id
  `);
  const stockPartNo = zz("SB");
  const stockPartId = yield* firstId(sql`
    INSERT INTO parts (part_no, kind, material_id, deckle_16ths, chop_16ths, is_stock_board,
                       sheet_cost)
    VALUES (${stockPartNo}, 'board', ${materialId}, 768, 1536, true, 9)
    RETURNING id
  `);
  yield* sql`
    INSERT INTO pallets (part_id, quantity, unit_cost) VALUES (${stockPartId}, 500, 0.5)
  `.pipe(Effect.orDie);
  return { supplier, woNo, stockPartId, stockPartNo };
});

/** A member of staff with `roles` and a sign-in row, to send, decide and be told. */
const staff = (roles: ReadonlyArray<Role>, name: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("U").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    }
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

const decodeTold = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      userId: Schema.String,
      kind: Schema.String,
      excerpt: Schema.String,
      path: Schema.String,
    }),
  ),
);

const decodeDay = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ day: Schema.String })));

const clients = Effect.gen(function* () {
  return {
    decisions: yield* RpcTest.makeClient(BoardDecisionRpcs),
    purchasing: yield* RpcTest.makeClient(PurchasingRpcs),
    production: yield* RpcTest.makeClient(ProductionRpcs),
    queues: yield* RpcTest.makeClient(QueueRpcs),
  };
});

layer(TestLive)("board sourcing decisions", (it) => {
  it.effect("sends a job, decides on stock sheets and puts them on the job sheet", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;

      const sent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo, note: "Rush job" });
      expect(sent.status).toBe("awaiting_decision");
      expect(sent.sendNote).toBe("Rush job");
      const again = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo }).pipe(Effect.flip);
      expect(again).toMatchObject({ _tag: "InvalidState" });
      const awaiting = yield* c.decisions.listBoardDecisions({ status: "awaiting_decision" });
      expect(awaiting.map((d) => d.woNo)).toContain(s.woNo);

      const options = yield* c.decisions.getBoardDecisionOptions({ id: sent.id });
      expect(options.proposal?.sheets).toBe(350);
      expect(options.blanks).toBe(700);
      expect(options.proposal?.stockSheets.map((x) => x.partId)).toEqual([s.stockPartId]);

      // More than is free is refused; nothing is reserved, so free stock is the limit.
      const tooMany = yield* c.decisions
        .decideBoardSourcing({
          id: sent.id,
          choice: "stock",
          stockPartId: s.stockPartId,
          sheets: 501,
        })
        .pipe(Effect.flip);
      expect(tooMany).toMatchObject({ _tag: "ValidationFailed" });

      const decided = yield* c.decisions.decideBoardSourcing({
        id: sent.id,
        choice: "stock",
        stockPartId: s.stockPartId,
        sheets: 175,
        note: "Use the 48 x 96",
      });
      expect(decided).toMatchObject({
        status: "decided",
        choice: "stock",
        stockPartNo: s.stockPartNo,
        sheets: 175,
        numberUp: 4,
        sheetDeckle16ths: 768,
        sheetChop16ths: 1536,
        decisionNote: "Use the 48 x 96",
      });

      // The job now runs from stock: not on Board to order, and its board says so.
      const proposals = yield* c.purchasing.listJobBoardProposals({});
      expect(proposals.map((p) => p.worksOrderNo)).not.toContain(s.woNo);
      const [status] = yield* c.queues.jobBoardStatus({ asOf: businessDate(), woNo: s.woNo });
      expect(status?.state).toBe("from_stock");

      // The job sheet prints the stock sheet, its size, number up and the sheets chosen.
      const sheet = yield* c.production.getJobSheet({ woNo: s.woNo });
      expect(sheet.board).toMatchObject({
        source: "stock",
        partNo: s.stockPartNo,
        sheetDeckle16ths: 768,
        sheetChop16ths: 1536,
        numberUp: 4,
        sheetsRequired: 175,
      });
      expect([sheet.numberOutDeckle, sheet.numberOutChop]).toEqual([2, 2]);

      const processed = yield* c.decisions.processBoardDecision({ id: sent.id });
      expect(processed.purchaseOrder).toBeNull();
      expect(processed.decision.status).toBe("processed");
      expect(processed.decision.events.map((e) => e.action)).toEqual([
        "sent",
        "decided",
        "processed",
      ]);
      expect(processed.decision.events[1]?.summary).toBe(
        `Stock sheets: 175 of 48 × 96 in, 4 up (${s.stockPartNo})`,
      );
      const twice = yield* c.decisions.processBoardDecision({ id: sent.id }).pipe(Effect.flip);
      expect(twice).toMatchObject({ _tag: "InvalidState" });
    }),
  );

  it.effect("orders plain sheets when the decider leaves off the item's mill scores", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const c = yield* clients;
      const s = yield* setup;
      yield* sql`
        UPDATE spec_versions v SET mill_scores_16ths = '{94,70,94}'::int[]
        FROM works_orders w JOIN parts p ON p.id = w.part_id
        WHERE w.wo_no = ${s.woNo} AND v.id = p.spec_version_id
      `.pipe(Effect.orDie);
      const sent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo });
      const options = yield* c.decisions.getBoardDecisionOptions({ id: sent.id });
      expect(options.proposal?.millScores16ths).toEqual([94, 70, 94]);
      expect(options.decision.withMillScores).toBe(true);

      const decided = yield* c.decisions.decideBoardSourcing({
        id: sent.id,
        choice: "order",
        supplierCode: s.supplier,
        sheets: 350,
        withMillScores: false,
        wasDecidedAt: null,
      });
      expect(decided.withMillScores).toBe(false);
      // Somebody with the dialog still open from before is told, and changes nothing.
      const late = yield* c.decisions
        .decideBoardSourcing({
          id: sent.id,
          choice: "order",
          supplierCode: s.supplier,
          sheets: 90,
          wasDecidedAt: null,
        })
        .pipe(Effect.flip);
      expect(late).toMatchObject({ _tag: "InvalidState" });
      const { purchaseOrder } = yield* c.decisions.processBoardDecision({ id: sent.id });
      expect(purchaseOrder!.lines).toEqual([
        expect.objectContaining({ millScores16ths: [94, 70, 94], withMillScores: false }),
      ]);
    }),
  );

  it.effect("raises the board PO from an order decision, and never orders twice", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      const sent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo });
      const notSold = yield* c.decisions
        .decideBoardSourcing({
          id: sent.id,
          choice: "order",
          supplierCode: yield* fixtures.supplier(),
          sheets: 350,
        })
        .pipe(Effect.flip);
      expect(notSold).toMatchObject({ _tag: "ValidationFailed" });

      const decided = yield* c.decisions.decideBoardSourcing({
        id: sent.id,
        choice: "order",
        supplierCode: s.supplier,
        sheets: 360,
        dueOn: "2034-05-01" as never,
      });
      expect(decided).toMatchObject({ choice: "order", supplierCode: s.supplier, sheets: 360 });
      expect(decided.dueOn).toBe("2034-05-01");

      const { decision, purchaseOrder } = yield* c.decisions.processBoardDecision({
        id: sent.id,
      });
      expect(purchaseOrder).not.toBeNull();
      expect(purchaseOrder!.supplierCode).toBe(s.supplier);
      expect(purchaseOrder!.lines).toEqual([
        expect.objectContaining({ worksOrderNo: s.woNo, quantity: 360, dueOn: "2034-05-01" }),
      ]);
      expect(decision).toMatchObject({ status: "processed", poNo: purchaseOrder!.poNo });

      // Sent again, decided again: the board is on order now, so processing refuses.
      const resent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo });
      expect(resent.id).not.toBe(sent.id);
      const options = yield* c.decisions.getBoardDecisionOptions({ id: resent.id });
      expect(options.proposal?.orderedSheets).toBe(360);
      yield* c.decisions.decideBoardSourcing({
        id: resent.id,
        choice: "order",
        supplierCode: s.supplier,
        sheets: 100,
      });
      const doubled = yield* c.decisions.processBoardDecision({ id: resent.id }).pipe(Effect.flip);
      expect(doubled).toMatchObject({ _tag: "InvalidState" });
      const cancelled = yield* c.decisions.cancelBoardDecision({
        id: resent.id,
        reason: "Board already on order",
      });
      expect(cancelled).toMatchObject({
        status: "cancelled",
        cancelReason: "Board already on order",
      });
    }),
  );

  it.effect("sends a decision back to the office, and takes it again when sent again", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      const sent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo });
      const returned = yield* c.decisions.returnBoardDecision({
        id: sent.id,
        note: "Can the customer take a heavier board?",
      });
      expect(returned).toMatchObject({
        status: "returned",
        returnNote: "Can the customer take a heavier board?",
      });
      const decideReturned = yield* c.decisions
        .decideBoardSourcing({ id: sent.id, choice: "order", supplierCode: s.supplier, sheets: 1 })
        .pipe(Effect.flip);
      expect(decideReturned).toMatchObject({ _tag: "InvalidState" });

      const resent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo, note: "Yes" });
      expect(resent).toMatchObject({ id: sent.id, status: "awaiting_decision", sendNote: "Yes" });
      expect(resent.events.map((e) => e.action)).toEqual(["sent", "returned", "resent"]);
      const counts = yield* c.queues.workQueues({ asOf: businessDate() });
      expect(counts.boardDecisionsAwaiting).toBeGreaterThan(0);
    }),
  );

  it.effect("cancels an open decision when its job is cancelled", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      const sent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo });
      yield* c.production.cancelWorksOrder({ woNo: s.woNo });
      const [after] = yield* c.decisions.listBoardDecisions({ woNo: s.woNo });
      expect(after).toMatchObject({
        id: sent.id,
        status: "cancelled",
        cancelReason: "The job was cancelled.",
      });
      const send = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo }).pipe(Effect.flip);
      expect(send).toMatchObject({ _tag: "InvalidState" });
    }),
  );

  it.effect("lets the office send, the decider decide and purchasing process", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      const readonly = yield* c.decisions
        .sendForBoardDecision({ woNo: s.woNo })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(readonly).toMatchObject({ _tag: "Forbidden" });
      const shopfloor = yield* c.decisions
        .listBoardDecisions({})
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(shopfloor).toMatchObject({ _tag: "Forbidden", permission: "purchasing.view" });

      const sent = yield* c.decisions
        .sendForBoardDecision({ woNo: s.woNo })
        .pipe(asRoles(["sales"]));
      const salesDecides = yield* c.decisions
        .decideBoardSourcing({
          id: sent.id,
          choice: "order",
          supplierCode: s.supplier,
          sheets: 350,
        })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(salesDecides).toMatchObject({ _tag: "Forbidden", permission: "purchasing.decide" });

      const decided = yield* c.decisions
        .decideBoardSourcing({
          id: sent.id,
          choice: "order",
          supplierCode: s.supplier,
          sheets: 350,
          pricePerMsf: 95,
        })
        .pipe(asRoles(["purchasing"]));
      expect(decided.pricePerMsf).toBe(95);
      // The price is a cost: hidden from the office without `costs.view`.
      const [seenBySales] = yield* c.decisions
        .listBoardDecisions({ woNo: s.woNo })
        .pipe(asRoles(["sales"]));
      expect(seenBySales?.pricePerMsf).toBeNull();

      const salesProcesses = yield* c.decisions
        .processBoardDecision({ id: sent.id })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(salesProcesses).toMatchObject({ _tag: "Forbidden", permission: "purchasing.edit" });
      const queues = yield* c.queues.workQueues({ asOf: businessDate() }).pipe(asRoles(["sales"]));
      expect(queues.boardDecisionsAwaiting).toBeNull();
      expect(queues.boardDecisionsReturned).not.toBeNull();
      const buyer = yield* c.queues
        .workQueues({ asOf: businessDate() })
        .pipe(asRoles(["purchasing"]));
      expect(buyer.boardDecisionsAwaiting).not.toBeNull();
      expect(buyer.boardDecisionsToProcess).not.toBeNull();

      const { purchaseOrder } = yield* c.decisions
        .processBoardDecision({ id: sent.id })
        .pipe(asRoles(["purchasing"]));
      expect(purchaseOrder?.lines[0]).toMatchObject({ quantity: 350, price: 95 });
    }),
  );
  it.effect("puts a job on stock board of another grade from Board to order, and issues it", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      const sql = yield* SqlClient.SqlClient;
      // Another grade's stock sheet, 50" x 100": the 18 5/16" x 46" blank goes 2 across and
      // 2 down, 4 up, using 67.4% of the sheet.
      const otherMaterialId = yield* firstId(sql`
        INSERT INTO materials (grade, flute_code, description)
        VALUES (${`${zz("G")} ECT 44 B`}, NULL, 'Test board') RETURNING id
      `);
      const otherPartNo = zz("SB");
      const otherPartId = yield* firstId(sql`
        INSERT INTO parts (part_no, kind, material_id, deckle_16ths, chop_16ths, is_stock_board,
                           sheet_cost)
        VALUES (${otherPartNo}, 'board', ${otherMaterialId}, 800, 1600, true, 0)
        RETURNING id
      `);
      yield* sql`
        INSERT INTO pallets (part_id, quantity, unit_cost) VALUES (${otherPartId}, 300, 0.75)
      `.pipe(Effect.orDie);

      // Every stock board with free stock, whatever its grade.
      const sheets = yield* c.decisions.listStockBoardSheets({});
      const other = sheets.find((x) => x.partId === otherPartId);
      expect(other).toMatchObject({ partNo: otherPartNo, sheetW: 50, sheetL: 100, free: 300 });
      expect(other?.unitCost).toBe(0.75);
      expect(sheets.map((x) => x.partId)).toContain(s.stockPartId);
      // Costs are hidden without `costs.view`.
      const seenBySales = yield* c.decisions.listStockBoardSheets({}).pipe(asRoles(["sales"]));
      expect(seenBySales.find((x) => x.partId === otherPartId)?.unitCost).toBe(0);
      // The shop floor picks a sample's stock sheet from the same list when issuing its board.
      const seenByFloor = yield* c.decisions.listStockBoardSheets({}).pipe(asRoles(["shopfloor"]));
      expect(seenByFloor.find((x) => x.partId === otherPartId)?.unitCost).toBe(0);

      // Choosing stock is the decider's, wherever it is done.
      const salesUses = yield* c.decisions
        .useStockBoardForJob({ woNo: s.woNo, stockPartId: otherPartId, sheets: 175 })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(salesUses).toMatchObject({ _tag: "Forbidden", permission: "purchasing.decide" });
      const tooMany = yield* c.decisions
        .useStockBoardForJob({ woNo: s.woNo, stockPartId: otherPartId, sheets: 301 })
        .pipe(Effect.flip);
      expect(tooMany).toMatchObject({ _tag: "ValidationFailed" });
      // Refused with nothing left behind: the job is still on Board to order, undecided.
      expect(yield* c.decisions.listBoardDecisions({ woNo: s.woNo })).toEqual([]);

      const decided = yield* c.decisions.useStockBoardForJob({
        woNo: s.woNo,
        stockPartId: otherPartId,
        sheets: 175,
        note: "Use up the 44",
      });
      expect(decided).toMatchObject({
        status: "decided",
        choice: "stock",
        stockPartNo: otherPartNo,
        sheets: 175,
        numberUp: 4,
        decisionNote: "Use up the 44",
      });
      expect(decided.events.map((e) => e.action)).toEqual(["sent", "decided"]);

      // Off Board to order at once, before any board is issued.
      const proposals = yield* c.purchasing.listJobBoardProposals({});
      expect(proposals.map((p) => p.worksOrderNo)).not.toContain(s.woNo);

      // Choosing again changes the open decision rather than adding one.
      const again = yield* c.decisions.useStockBoardForJob({
        woNo: s.woNo,
        stockPartId: otherPartId,
        sheets: 180,
      });
      expect(again.id).toBe(decided.id);
      expect(again.sheets).toBe(180);

      // The decided sheet is the job's own board: issued without being a substitute, and the
      // sheets it needs are those decided.
      const job = yield* c.production.getWorksOrder({ woNo: s.woNo });
      expect(job.boardPartId).toBe(otherPartId);
      expect(job.boardRequiredQty).toBe(180);
      const [issued] = yield* c.production.issueMaterial({
        woNo: s.woNo,
        partId: otherPartId,
        quantity: 180,
      });
      expect(issued?.substitute).toBe(false);
    }),
  );

  it.effect("prints the MSF of the job's board, before a decision and on stock sheets", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      // Not decided yet: the sheets ordered for the job, the same MSF Board to order proposes.
      const before = yield* c.production.getJobSheet({ woNo: s.woNo });
      const [proposal] = (yield* c.purchasing.listJobBoardProposals({})).filter(
        (p) => p.worksOrderNo === s.woNo,
      );
      expect(before.board).toMatchObject({ source: "mill", sheetsRequired: 350 });
      expect(before.board?.msf).toBeGreaterThan(0);
      expect(before.board?.msf).toBe(proposal?.msf);

      // Decided onto stock sheets: the 175 48" x 96" sheets (32 ft² each) chosen, 5.6 MSF.
      const sent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo });
      yield* c.decisions.decideBoardSourcing({
        id: sent.id,
        choice: "stock",
        stockPartId: s.stockPartId,
        sheets: 175,
      });
      const after = yield* c.production.getJobSheet({ woNo: s.woNo });
      expect(after.board).toMatchObject({ source: "stock", sheetsRequired: 175, msf: 5.6 });
    }),
  );

  it.effect(
    "needs a question to send back, tells who sent the job, and tells the decider the answer",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const c = yield* clients;
        const s = yield* setup;
        const office = yield* staff(["sales"], "ZZ Office");
        const decider = yield* staff(["purchasing"], "ZZ Decider");
        const sent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo }).pipe(as(office));

        // A question of spaces is no question: refused, and nothing changes.
        const blank = yield* c.decisions
          .returnBoardDecision({ id: sent.id, note: "   " })
          .pipe(as(decider), Effect.flip);
        expect(blank).toMatchObject({ _tag: "ValidationFailed" });
        const told = () =>
          sql`
          SELECT user_id AS "userId", kind, excerpt, path FROM notifications
          WHERE record_kind = 'job' AND record_key = ${String(s.woNo)}
          ORDER BY id
        `.pipe(Effect.flatMap(decodeTold), Effect.orDie);
        expect(yield* told()).toEqual([]);

        const returned = yield* c.decisions
          .returnBoardDecision({ id: sent.id, note: "Can the customer take 44 ECT?" })
          .pipe(as(decider));
        expect(returned).toMatchObject({ status: "returned", returnedByName: "ZZ Decider" });
        // Whoever sent the job is told, opening the office's Sent back tab.
        expect(yield* told()).toEqual([
          {
            userId: office.id,
            kind: "change",
            excerpt: "Board decision sent back to the office: Can the customer take 44 ECT?",
            path: "/board-decisions?view=returned",
          },
        ]);
        const backs = yield* c.decisions
          .listBoardDecisions({ status: "returned" })
          .pipe(as(office));
        expect(backs.find((d) => d.id === sent.id)).toMatchObject({
          returnNote: "Can the customer take 44 ECT?",
          customerDueOn: expect.any(String),
        });

        // The office answers: back to the decider, who is told the answer.
        const resent = yield* c.decisions
          .sendForBoardDecision({ woNo: s.woNo, note: "Yes, 44 ECT is fine" })
          .pipe(as(office));
        expect(resent.status).toBe("awaiting_decision");
        expect(resent.events.map((e) => [e.action, e.note, e.byName])).toEqual([
          ["sent", "", "ZZ Office"],
          ["returned", "Can the customer take 44 ECT?", "ZZ Decider"],
          ["resent", "Yes, 44 ECT is fine", "ZZ Office"],
        ]);
        expect((yield* told()).slice(1)).toEqual([
          {
            userId: decider.id,
            kind: "change",
            excerpt: "Sent for a board decision again, with the answer: Yes, 44 ECT is fine",
            path: "/board-decisions?view=decide",
          },
        ]);
        const stillBack = yield* c.decisions.listBoardDecisions({ status: "returned" });
        expect(stillBack.map((d) => d.id)).not.toContain(sent.id);
      }),
  );

  it.effect("works out when the board is needed the same way as Board to order", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const c = yield* clients;
        const s = yield* setup;
        // The plant's working days only: Monday is a catch-up day, weekends are closed, and so
        // is a day the company calendar closes. Fri 06/15/35 less 3: Thu, Wed, Tue.
        const before = (day: string, days: number) =>
          sql`SELECT plant_working_days_before(${day}::date, ${days})::text AS day`.pipe(
            Effect.flatMap(decodeDay),
            Effect.map((rows) => rows[0]!.day),
            Effect.orDie,
          );
        expect(yield* before("2035-06-15", 3)).toBe("2035-06-12");
        expect(yield* before("2035-06-15", 0)).toBe("2035-06-15");
        yield* sql`
          INSERT INTO calendar_days (machine_code, day, hours) VALUES (NULL, '2035-06-13', 0)
        `.pipe(Effect.orDie);
        expect(yield* before("2035-06-15", 3)).toBe("2035-06-08");
        yield* sql`DELETE FROM calendar_days WHERE machine_code IS NULL AND day = '2035-06-13'`.pipe(
          Effect.orDie,
        );

        // Nothing planned and no board date: an estimate, the board lead days before it is due.
        yield* sql`UPDATE works_orders SET due_on = '2035-06-15' WHERE wo_no = ${s.woNo}`.pipe(
          Effect.orDie,
        );
        yield* c.production.updatePlanningSettings({ boardLeadDays: 3 });
        const sent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo });
        expect(sent).toMatchObject({
          customerDueOn: "2035-06-15",
          boardRequiredOn: "2035-06-12",
          boardRequiredEstimated: true,
        });
        const proposal = (yield* c.purchasing.listJobBoardProposals({})).find(
          (p) => p.worksOrderNo === s.woNo,
        );
        expect(proposal).toMatchObject({
          customerDueOn: "2035-06-15",
          requiredBy: "2035-06-12",
          requiredByEstimated: true,
        });

        // The setting moves it; the planning buffer stays as it was.
        const { bufferDays } = yield* c.production.planningSettings();
        const set = yield* c.production.updatePlanningSettings({ boardLeadDays: 1 });
        expect(set).toMatchObject({ boardLeadDays: 1, bufferDays });
        const [later] = yield* c.decisions.listBoardDecisions({ woNo: s.woNo });
        expect(later?.boardRequiredOn).toBe("2035-06-14");

        // A board date on the order is no estimate, on both screens.
        yield* sql`
          UPDATE works_orders SET board_required_on = '2035-06-01' WHERE wo_no = ${s.woNo}
        `.pipe(Effect.orDie);
        const [dated] = yield* c.decisions.listBoardDecisions({ woNo: s.woNo });
        expect(dated).toMatchObject({
          boardRequiredOn: "2035-06-01",
          boardRequiredEstimated: false,
        });
        const options = yield* c.decisions.getBoardDecisionOptions({ id: sent.id });
        expect(options.proposal).toMatchObject({
          requiredBy: "2035-06-01",
          requiredByEstimated: false,
        });
      }),
    ),
  );
});
