import { expect, layer } from "@effect/vitest";
import {
  BoardDecisionRpcs,
  businessDate,
  type IsoDate,
  ProductionPlanRpcs,
  ProductionRpcs,
  PurchasingRpcs,
  QueueRpcs,
  type Role,
  StockRpcs,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { addDays } from "../src/production/Calendar.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { ProductionPlanHandlers } from "../src/production/ProductionPlanRepo.ts";
import { BoardDecisionHandlers } from "../src/purchasing/boardDecisionHandlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { as, asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Board sourcing decisions (BoardDecision.ts): the office sends a job, the decider chooses
 * stock sheets or an order (or sends it back), and the office processes it.
 */

const TestLive = testLayer(
  Layer.mergeAll(
    BoardDecisionHandlers,
    PurchasingHandlers,
    ProductionHandlers,
    ProductionPlanHandlers,
    QueueHandlers,
    StockHandlers,
  ),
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
  return { supplier, customerCode, woNo, stockPartId, stockPartNo };
});

/** Another open job of 700 for job `woNo`'s item. */
const anotherJob = (woNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* firstId(sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      SELECT next_number('sales_order'), part_id, 700, current_date + 14
      FROM works_orders WHERE wo_no = ${woNo}
      RETURNING wo_no AS id
    `);
  });

/**
 * Gives job `woNo`'s item a second component: a 12 1/2" x 18 3/4" blank, one a box, 3 x 2 out of
 * a 37 1/2" square sheet, so its 700 boxes take 117 sheets.
 */
const addSecondComponent = (woNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE spec_versions v
      SET blank2_width_16ths = 200, blank2_length_16ths = 300,
          number_out_deckle2 = 3, number_out_chop2 = 2
      FROM works_orders w JOIN parts p ON p.id = w.part_id
      WHERE w.wo_no = ${woNo} AND v.id = p.spec_version_id
    `.pipe(Effect.orDie);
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
    plan: yield* RpcTest.makeClient(ProductionPlanRpcs),
    queues: yield* RpcTest.makeClient(QueueRpcs),
    stock: yield* RpcTest.makeClient(StockRpcs),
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

      // More than is free is refused.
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

  it.effect("sets aside board that came as another size until somebody accepts it", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      const proposalOf = Effect.map(c.purchasing.listJobBoardProposals({}), (all) =>
        all.find((p) => p.worksOrderNo === s.woNo),
      );
      const stateOf = Effect.map(
        c.queues.jobBoardStatus({ asOf: businessDate(), woNo: s.woNo }),
        ([job]) => job?.state,
      );
      const [raised] = yield* c.purchasing.raiseJobBoardPurchaseOrders({
        lines: [{ worksOrderNo: s.woNo, component: 1, supplierCode: s.supplier, quantity: 350 }],
      });
      const po = raised!;
      const line = po.lines[0]!;
      const note = "Came 36 x 46";
      const blank = yield* c.purchasing
        .receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: line.id, quantity: 350, notAsOrdered: " " }],
        })
        .pipe(Effect.flip);
      expect(blank).toMatchObject({ _tag: "ValidationFailed" });
      yield* c.purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: line.id, quantity: 350, notAsOrdered: note }],
      });

      // It covers nothing: the job is back on Board to order, saying what came.
      expect(yield* stateOf).toBe("to_order");
      expect(yield* proposalOf).toMatchObject({
        heldSheets: 0,
        sheets: 350,
        setAside: { sheets: 350, note },
      });
      const job = yield* c.production.getWorksOrder({ woNo: s.woNo });
      expect(job.setAsideBoard).toMatchObject([{ poNo: po.poNo, sheets: 350, note }]);
      const notes = Effect.map(c.stock.listPallets({ worksOrderNo: s.woNo }), (pallets) =>
        pallets.map((p) => p.notAsOrdered),
      );
      expect(yield* notes).toEqual([note]);
      const [followUp] = yield* c.purchasing.listPurchaseFollowUps({ poNo: po.poNo });
      expect(followUp).toMatchObject({
        reason: "wrong_goods",
        action: "ask_for_credit",
        quantity: 350,
        setAsideSheets: 350,
        note,
      });
      const issue = c.production.issueMaterial({
        woNo: s.woNo,
        partId: line.partId!,
        quantity: 350,
      });
      expect(yield* Effect.flip(issue)).toMatchObject({ _tag: "InsufficientStock", available: 0 });

      const grnLineId = job.setAsideBoard[0]!.grnLineId;
      const accepted = yield* c.purchasing.acceptReceivedBoard({ grnLineId, note: "Blank fits" });
      expect(accepted).toEqual({ sheets: 350, worksOrderNo: s.woNo });
      expect(yield* notes).toEqual([null]);
      expect(yield* stateOf).toBe("received");
      expect(yield* proposalOf).toBeUndefined();
      const [open] = yield* c.purchasing.listPurchaseFollowUps({ poNo: po.poNo });
      expect(open).toMatchObject({ setAsideSheets: 0, clearedAt: null });
      const again = yield* c.purchasing.acceptReceivedBoard({ grnLineId }).pipe(Effect.flip);
      expect(again).toMatchObject({ _tag: "InvalidState" });
      yield* issue;
      expect(yield* stateOf).toBe("issued");
    }),
  );

  it.effect("keeps what too few stock sheets leave short on Board to order and the job sheet", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      const proposalOf = Effect.map(c.purchasing.listJobBoardProposals({}), (all) =>
        all.find((p) => p.worksOrderNo === s.woNo),
      );
      // 35 sheets, 4 up, make 140 of 700: the other 560 take 280 of the item's sheets, 2 up.
      yield* c.decisions.useStockBoardForJob({
        woNo: s.woNo,
        stockPartId: s.stockPartId,
        sheets: 35,
      });
      const rest = yield* proposalOf;
      expect(rest).toMatchObject({
        neededSheets: 280,
        sheets: 280,
        shortBlanks: 560,
        stockDecided: { partNo: s.stockPartNo, sheets: 35, blanks: 140 },
      });
      const sheet = yield* c.production.getJobSheet({ woNo: s.woNo });
      expect(sheet.board).toMatchObject({ sheetsRequired: 35, rest: { sheets: 280, numberUp: 2 } });
      const [status] = yield* c.queues.jobBoardStatus({ asOf: businessDate(), woNo: s.woNo });
      expect(status?.state).toBe("to_order");
      const job = yield* c.production.getWorksOrder({ woNo: s.woNo });
      // 5% extra on the 35 from stock (37), none on the 280 ordered.
      expect(job).toMatchObject({ boardRequiredQty: 315, boardRestQty: 280, boardTargetQty: 317 });

      // Issuing the stock sheets decided does not count twice against the rest.
      yield* c.production.issueMaterial({
        woNo: s.woNo,
        partId: s.stockPartId,
        quantity: 35,
      });
      expect((yield* proposalOf)?.sheets).toBe(280);

      // The rest ordered, the job is off the list.
      yield* c.purchasing.raiseJobBoardPurchaseOrders({
        lines: [{ worksOrderNo: s.woNo, supplierCode: s.supplier, quantity: 280 }],
      });
      expect(yield* proposalOf).toBeUndefined();

      // Enough of them, or as near as a delivery may be short, leaves nothing to order.
      const near = yield* anotherJob(s.woNo);
      yield* c.decisions.useStockBoardForJob({
        woNo: near,
        stockPartId: s.stockPartId,
        sheets: 160,
      });
      const left = yield* c.purchasing.listJobBoardProposals({});
      expect(left.map((p) => p.worksOrderNo)).not.toContain(near);
    }).pipe(rolledBack),
  );

  it.effect("prints the flute of the board the job runs on, not its style's", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const c = yield* clients;
      const s = yield* setup;
      yield* sql`
        INSERT INTO flutes (code, description, board_flutes, thickness_16ths)
        VALUES ('C', 'C flute', '{C}', 3), ('BC', 'BC flute', '{B,C}', 5),
               ('D', 'BC double wall', '{B,C}', 5)
        ON CONFLICT (code) DO NOTHING`.pipe(Effect.orDie);
      const styleId = yield* firstId(sql`
        INSERT INTO styles (style_no, flute_code, description)
        VALUES (${zz("S")}, 'D', 'ZZ double wall') RETURNING id`);
      yield* sql`
        UPDATE spec_versions SET style_id = ${styleId}
        WHERE id = (SELECT p.spec_version_id FROM works_orders w JOIN parts p ON p.id = w.part_id
                    WHERE w.wo_no = ${s.woNo})`.pipe(Effect.orDie);
      yield* sql`
        UPDATE materials SET flute_code = 'BC'
        WHERE id = (SELECT material_id FROM parts WHERE id = ${s.stockPartId})`.pipe(Effect.orDie);
      const sheet = yield* c.production.getJobSheet({ woNo: s.woNo });
      expect([sheet.fluteCode, sheet.board?.fluteCode]).toEqual(["BC", "BC"]);

      // Moved to a stock sheet of another flute, it prints that one's.
      const other = yield* firstId(sql`
        INSERT INTO materials (grade, flute_code, description)
        VALUES (${`${zz("G")} C`}, 'C', 'ZZ other board') RETURNING id`);
      yield* sql`UPDATE parts SET material_id = ${other} WHERE id = ${s.stockPartId}`.pipe(
        Effect.orDie,
      );
      yield* c.decisions.useStockBoardForJob({
        woNo: s.woNo,
        stockPartId: s.stockPartId,
        sheets: 175,
      });
      const moved = yield* c.production.getJobSheet({ woNo: s.woNo });
      expect(moved.fluteCode).toBe("C");
    }),
  );

  it.effect("issues a stock decision's sheets as it is processed, oldest PO first", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const c = yield* clients;
      const s = yield* setup;
      // The 500 came in first, on one PO; 100 more on a later one.
      yield* sql`UPDATE pallets SET po_ref = 'ZZ1', created_at = now() - interval '2 days'
                 WHERE part_id = ${s.stockPartId}`.pipe(Effect.orDie);
      yield* sql`INSERT INTO pallets (part_id, quantity, unit_cost, po_ref)
                 VALUES (${s.stockPartId}, 100, 0.5, 'ZZ2')`.pipe(Effect.orDie);
      const decide = (woNo: number, sheets: number) =>
        c.decisions.useStockBoardForJob({ woNo, stockPartId: s.stockPartId, sheets });
      const onHand = c.decisions
        .listStockBoardSheets({ woNo: s.woNo })
        .pipe(Effect.map((all) => all.find((x) => x.partId === s.stockPartId)?.free));
      const decided = yield* decide(s.woNo, 175);

      // 175 needed and 5% more is 184: off stock, and on the docket as issued.
      const processed = yield* c.decisions.processBoardDecision({
        id: decided.id,
        issue: { quantity: 184, overagePct: 5, wasDecidedAt: decided.decidedAt },
      });
      expect(processed).toMatchObject({ issuedSheets: 184, purchaseOrder: null });
      expect(processed.decision).toMatchObject({ status: "processed", boardIssued: 184 });
      expect(processed.decision.events.at(-1)?.summary).toBe(
        `Job sheet prints stock sheet ${s.stockPartNo}; 184 sheets issued to the job from PO ZZ1`,
      );
      expect(yield* onHand).toBe(416);
      const sheet = yield* c.production.getJobSheet({ woNo: s.woNo });
      expect(sheet).toMatchObject({ issuedQty: 184, board: { sheetsRequired: 175 } });
      const job = yield* c.production.getWorksOrder({ woNo: s.woNo });
      expect(job.boardOveragePct).toBe(5);

      // Pressing it again takes no more.
      const twice = yield* c.decisions
        .processBoardDecision({
          id: decided.id,
          issue: { quantity: 184, wasDecidedAt: decided.decidedAt },
        })
        .pipe(Effect.flip);
      expect(twice).toMatchObject({ _tag: "InvalidState" });
      expect(yield* onHand).toBe(416);

      // Another job takes them from the PO chosen for it.
      const second = yield* anotherJob(s.woNo);
      const other = yield* decide(second, 90);
      const chosen = yield* c.decisions.processBoardDecision({
        id: other.id,
        issue: { quantity: 90, fromPoRef: "ZZ2", wasDecidedAt: other.decidedAt },
      });
      expect(chosen.decision.events.at(-1)?.summary).toContain(
        "90 sheets issued to the job from PO ZZ2",
      );
    }),
  );

  it.effect("keeps how a job was made once it is finished: its stock sheets and its decision", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      const decided = yield* c.decisions.useStockBoardForJob({
        woNo: s.woNo,
        stockPartId: s.stockPartId,
        sheets: 175,
      });
      yield* c.production.issueMaterial({ woNo: s.woNo, partId: s.stockPartId, quantity: 175 });
      const run = yield* c.production.getJobSheet({ woNo: s.woNo });
      expect(run.board).toMatchObject({ sheetsRequired: 175 });

      // Finished with the decision never pressed as processed: the sheets were still used.
      yield* c.production.completeWorksOrder({ woNo: s.woNo, reason: "ZZ all made" });
      const after = yield* c.production.getJobSheet({ woNo: s.woNo });
      expect(after).toMatchObject({ board: run.board, issuedQty: 175 });
      const [kept] = yield* c.decisions.listBoardDecisions({
        woNo: s.woNo,
        includeClosed: true,
      });
      expect(kept).toMatchObject({ id: decided.id, status: "processed" });
      expect(kept?.events.at(-1)?.note).toBe("The job was completed.");
    }),
  );

  it.effect("wants the board before a supplier's step that comes first, not before our own", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const c = yield* clients;
        const s = yield* setup;
        const m = yield* fixtures.machine();
        yield* c.production.updatePlanningSettings({ boardLeadDays: 3 });
        yield* sql`
          INSERT INTO job_operations (wo_no, seq, machine_code, outside_process_code, planned_qty,
                                      planned_on)
          VALUES (${s.woNo}, 10, ${m}, 'PRINT', 700, NULL),
                 (${s.woNo}, 20, ${m}, NULL, 700, '2035-06-28')
        `.pipe(Effect.orDie);
        const wanted = c.purchasing
          .listJobBoardProposals({})
          .pipe(Effect.map((all) => all.find((p) => p.worksOrderNo === s.woNo)?.requiredBy));
        // Not on order yet: 3 working days before our step after it, Mondays not being one.
        expect(yield* wanted).toBe("2035-06-22");
        const [step] = yield* sql`
          SELECT id FROM job_operations WHERE wo_no = ${s.woNo} AND seq = 10
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        const poNo = yield* firstId(sql`
          INSERT INTO purchase_orders (po_no, type, category, supplier_code)
          VALUES (next_number('purchase'), 'sundry', 'out_work', ${s.supplier})
          RETURNING po_no AS id
        `);
        yield* sql`
          INSERT INTO purchase_order_lines (po_no, line_no, quantity, works_order_no,
                                            job_operation_id, due_on)
          VALUES (${poNo}, 1, 700, ${s.woNo}, ${step!.id}, '2035-06-15')
        `.pipe(Effect.orDie);
        // On order for 06/15: 3 working days before that.
        expect(yield* wanted).toBe("2035-06-12");
      }),
    ),
  );

  it.effect("leaves a decision to process when its board can't be issued with it", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      const decided = yield* c.decisions.useStockBoardForJob({
        woNo: s.woNo,
        stockPartId: s.stockPartId,
        sheets: 175,
      });
      const short = yield* c.decisions
        .processBoardDecision({
          id: decided.id,
          issue: { quantity: 501, wasDecidedAt: decided.decidedAt },
        })
        .pipe(Effect.flip);
      expect(short).toMatchObject({ _tag: "InsufficientStock", requested: 501, available: 500 });
      const [waiting] = yield* c.decisions.listBoardDecisions({ woNo: s.woNo });
      expect(waiting).toMatchObject({ status: "decided", boardIssued: 0 });
      expect(waiting?.events.map((e) => e.action)).toEqual(["sent", "decided"]);

      // Who may process but not issue board is refused the issue, and may still process.
      const notTheirs = yield* c.decisions
        .processBoardDecision({
          id: decided.id,
          issue: { quantity: 175, wasDecidedAt: decided.decidedAt },
        })
        .pipe(asRoles(["orderdesk"]), Effect.flip);
      expect(notTheirs).toMatchObject({ _tag: "Forbidden", permission: "production.book" });

      // Board issued from the job's page meanwhile is not issued again with the decision.
      yield* c.production.issueMaterial({
        woNo: s.woNo,
        partId: s.stockPartId,
        quantity: 184,
      });
      const again = yield* c.decisions
        .processBoardDecision({
          id: decided.id,
          issue: { quantity: 184, wasDecidedAt: decided.decidedAt },
        })
        .pipe(Effect.flip);
      expect(again).toMatchObject({ _tag: "InvalidState" });
      const processed = yield* c.decisions
        .processBoardDecision({ id: decided.id })
        .pipe(asRoles(["orderdesk"]));
      expect(processed).toMatchObject({ issuedSheets: 0 });
      expect(processed.decision).toMatchObject({ status: "processed", boardIssued: 184 });
    }),
  );

  it.effect(
    "does not issue the sheets of a decision changed or sent back since it was opened",
    () =>
      Effect.gen(function* () {
        const c = yield* clients;
        const s = yield* setup;
        const opened = yield* c.decisions.useStockBoardForJob({
          woNo: s.woNo,
          stockPartId: s.stockPartId,
          sheets: 175,
        });
        yield* c.production.markJobSheetPrinted({ woNo: s.woNo });
        const changed = yield* c.decisions.decideBoardSourcing({
          id: opened.id,
          choice: "stock",
          stockPartId: s.stockPartId,
          sheets: 200,
        });
        expect(changed.jobSheetVoidNote).toContain("from 175 stock sheets");

        const issue = (wasDecidedAt: Date | null) =>
          c.decisions
            .processBoardDecision({ id: opened.id, issue: { quantity: 184, wasDecidedAt } })
            .pipe(Effect.flip);
        const outdated = yield* issue(opened.decidedAt);
        expect(outdated).toMatchObject({ _tag: "InvalidState" });
        expect(outdated.message).toContain("has just been changed");

        yield* c.decisions.returnBoardDecision({ id: opened.id, note: "Which flute?" });
        expect(yield* issue(changed.decidedAt)).toMatchObject({ _tag: "InvalidState" });

        const [waiting] = yield* c.decisions.listBoardDecisions({ woNo: s.woNo });
        expect(waiting).toMatchObject({ status: "returned", boardIssued: 0 });
      }),
  );

  it.effect("does not issue board that is being ordered from a supplier", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      const sent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo });
      const ordered = yield* c.decisions.decideBoardSourcing({
        id: sent.id,
        choice: "order",
        supplierCode: s.supplier,
        sheets: 350,
      });
      const refused = yield* c.decisions
        .processBoardDecision({
          id: sent.id,
          issue: { quantity: 350, wasDecidedAt: ordered.decidedAt },
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      const [waiting] = yield* c.decisions.listBoardDecisions({ woNo: s.woNo });
      expect(waiting).toMatchObject({ status: "decided", poNo: null });
    }),
  );

  it.effect("promises the same free stock sheets to one job at a time", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const c = yield* clients;
      const s = yield* setup;
      const second = yield* anotherJob(s.woNo);
      const decide = (woNo: number, sheets: number) =>
        c.decisions.useStockBoardForJob({ woNo, stockPartId: s.stockPartId, sheets });
      const inPicker = (woNo: number) =>
        c.decisions
          .listStockBoardSheets({ woNo })
          .pipe(Effect.map((all) => all.find((x) => x.partId === s.stockPartId)));
      yield* decide(s.woNo, 300);

      // 200 of the 500 are left for the second job; the first still sees its own as free.
      expect(yield* inPicker(second)).toMatchObject({ free: 200, promised: 300 });
      expect(yield* inPicker(s.woNo)).toMatchObject({ free: 500, promised: 0 });
      const refused = yield* decide(second, 201).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "ValidationFailed" });
      expect(refused.message).toContain("Only 200 free sheets");
      expect(refused.message).toContain(`promised to job ${s.woNo}`);
      yield* decide(second, 200);

      // 100 sheets turn out to be missing: the job promised first keeps its 300, due later or not.
      yield* sql`UPDATE pallets SET quantity = 400 WHERE part_id = ${s.stockPartId}`;
      yield* sql`UPDATE works_orders SET due_on = due_on + 7 WHERE wo_no = ${s.woNo}`;
      const board = (woNo: number) =>
        c.plan
          .productionPlan({
            dueTo: addDays(businessDate(), 60) as IsoDate,
            customerCode: s.customerCode as never,
          })
          .pipe(Effect.map((rows) => rows.find((r) => r.woNo === woNo)?.board));
      expect(yield* board(s.woNo)).toMatchObject({ stockQty: 400, promisedQty: 0, inStock: true });
      expect(yield* board(second)).toMatchObject({
        stockQty: 100,
        promisedQty: 300,
        inStock: false,
      });

      // What the first job is issued is no longer promised, nor in stock.
      yield* c.production.issueMaterial({ woNo: s.woNo, partId: s.stockPartId, quantity: 300 });
      expect(yield* inPicker(second)).toMatchObject({ free: 100, promised: 0 });
    }),
  );

  it.effect("counts the stock sheets jobs on a stock sheet item need as promised", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const c = yield* clients;
      const s = yield* setup;
      // A job of 1,600 whose item is cut from the sheet, 4 up: 400 sheets, with no decision.
      const customerCode = yield* fixtures.customer();
      const { specVersionId } = yield* fixtures.spec(customerCode);
      yield* sql`
        UPDATE spec_versions
        SET stock_board_part_id = ${s.stockPartId}, number_out_deckle = 2, number_out_chop = 2
        WHERE id = ${specVersionId}
      `;
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      yield* sql`
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
        VALUES (next_number('sales_order'), ${partId}, 1600, current_date + 14)
      `;
      const use = (sheets: number) =>
        c.decisions.useStockBoardForJob({ woNo: s.woNo, stockPartId: s.stockPartId, sheets });
      expect(yield* use(101).pipe(Effect.flip)).toMatchObject({ _tag: "ValidationFailed" });
      expect(yield* use(100)).toMatchObject({ sheets: 100 });
    }).pipe(Effect.catchTag("SqlError", Effect.die)),
  );

  it.effect("orders the job's second component with the decision, or leaves it to order", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const toOrder = (woNo: number) =>
        c.purchasing
          .listJobBoardProposals({})
          .pipe(
            Effect.map((all) =>
              all.filter((p) => p.worksOrderNo === woNo).map((p) => [p.component, p.sheets]),
            ),
          );
      const decideStock = (s: { woNo: number; stockPartId: number }, others: boolean) =>
        Effect.gen(function* () {
          const sent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo });
          const options = yield* c.decisions.getBoardDecisionOptions({ id: sent.id });
          expect(options.others).toEqual([
            expect.objectContaining({ component: 2, sheets: 117, problem: null }),
          ]);
          yield* c.decisions.decideBoardSourcing({
            id: sent.id,
            choice: "stock",
            stockPartId: s.stockPartId,
            sheets: 175,
            withOtherComponents: others,
          });
          return sent.id;
        });

      // Left out: the stock sheets settle the first component, and the second is still to order.
      const left = yield* setup;
      yield* addSecondComponent(left.woNo);
      const leftId = yield* decideStock(left, false);
      expect(yield* toOrder(left.woNo)).toEqual([[2, 117]]);
      const alone = yield* c.decisions.processBoardDecision({ id: leftId });
      expect([alone.purchaseOrder, alone.otherOrders]).toEqual([null, []]);
      expect(yield* toOrder(left.woNo)).toEqual([[2, 117]]);

      // Covered by the decision: processing it buys the second component's sheets.
      const both = yield* setup;
      yield* addSecondComponent(both.woNo);
      const bothId = yield* decideStock(both, true);
      const processed = yield* c.decisions.processBoardDecision({ id: bothId });
      expect(processed.purchaseOrder).toBeNull();
      expect(processed.otherOrders.map((o) => o.lines.map((l) => l.quantity))).toEqual([[117]]);
      expect(processed.decision.events.at(-1)?.summary).toContain(
        `component 2 on board PO ${processed.otherOrders[0]!.poNo}`,
      );
      expect(yield* toOrder(both.woNo)).toEqual([]);

      // An order decision puts both on the one supplier's PO.
      const order = yield* setup;
      yield* addSecondComponent(order.woNo);
      const sent = yield* c.decisions.sendForBoardDecision({ woNo: order.woNo });
      yield* c.decisions.decideBoardSourcing({
        id: sent.id,
        choice: "order",
        supplierCode: order.supplier,
        sheets: 350,
        withOtherComponents: true,
      });
      const ordered = yield* c.decisions.processBoardDecision({ id: sent.id });
      expect(ordered.purchaseOrder?.lines.map((l) => l.quantity)).toEqual([350, 117]);
      expect(ordered.otherOrders).toEqual([]);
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

  it.effect("puts a decision's board on its supplier's open PO until that has been sent", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      /** Job `woNo`'s decision to order 350 sheets from the supplier, as it is processed. */
      const decided = (woNo: number) =>
        Effect.gen(function* () {
          const sent = yield* c.decisions.sendForBoardDecision({ woNo });
          return yield* c.decisions.decideBoardSourcing({
            id: sent.id,
            choice: "order",
            supplierCode: s.supplier,
            sheets: 350,
          });
        });
      const first = yield* decided(s.woNo);
      expect(first.openPoNo).toBeNull();
      const raised = yield* c.decisions.processBoardDecision({ id: first.id });
      const poNo = raised.purchaseOrder!.poNo;

      const secondJob = yield* anotherJob(s.woNo);
      const second = yield* decided(secondJob);
      expect(second.openPoNo).toBe(poNo);
      const added = yield* c.decisions.processBoardDecision({ id: second.id, addToPoNo: poNo });
      expect(added.decision).toMatchObject({ status: "processed", poNo });
      expect(added.decision.events.at(-1)?.summary).toContain(`Added to board PO ${poNo}`);
      expect(added.purchaseOrder!.poNo).toBe(poNo);
      expect(added.purchaseOrder!.lines.map((l) => [l.worksOrderNo, l.quantity, l.price])).toEqual([
        [s.woNo, 350, 100],
        [secondJob, 350, 100],
      ]);

      // Once printed for the supplier it is not offered, and refuses more.
      const third = yield* decided(yield* anotherJob(s.woNo));
      yield* c.purchasing.markPurchaseOrdersPrinted({ poNos: [poNo] });
      const open = yield* c.decisions.listBoardDecisions({ status: "decided" });
      expect(open.find((d) => d.id === third.id)?.openPoNo).toBeNull();
      const late = yield* c.decisions
        .processBoardDecision({ id: third.id, addToPoNo: poNo })
        .pipe(Effect.flip);
      expect(late).toMatchObject({ _tag: "InvalidState" });
      expect((yield* c.purchasing.getPurchaseOrder({ poNo })).lines).toHaveLength(2);
    }),
  );

  it.effect("sends a decision back to the office, and takes it again when sent again", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      const sent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo });
      yield* c.decisions.returnBoardDecision({
        id: sent.id,
        note: "Can the customer take a heavier board?",
      });
      const decideReturned = yield* c.decisions
        .decideBoardSourcing({ id: sent.id, choice: "order", supplierCode: s.supplier, sheets: 1 })
        .pipe(Effect.flip);
      expect(decideReturned).toMatchObject({ _tag: "InvalidState" });

      const resent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo, note: "Yes" });
      expect(resent).toMatchObject({ id: sent.id, status: "awaiting_decision", sendNote: "Yes" });
      const counts = yield* c.queues.workQueues({ asOf: businessDate() });
      expect(counts.boardDecisionsAwaiting).toBeGreaterThan(0);
    }),
  );

  it.effect("voids a job sheet printed before stock sheets were chosen, and not for an order", () =>
    Effect.gen(function* () {
      const c = yield* clients;
      const s = yield* setup;
      const sent = yield* c.decisions.sendForBoardDecision({ woNo: s.woNo });
      expect(sent).toMatchObject({ jobSheetPrintedAt: null, jobSheetVoidNote: "" });
      yield* c.production.markJobSheetPrinted({ woNo: s.woNo });

      // The sheet prints the item's own board, which is what is ordered: it stands.
      const ordered = yield* c.decisions.decideBoardSourcing({
        id: sent.id,
        choice: "order",
        supplierCode: s.supplier,
        sheets: 350,
      });
      expect(ordered.jobSheetPrintedAt).not.toBeNull();

      const stock = { id: sent.id, choice: "stock", stockPartId: s.stockPartId } as const;
      const onStock = yield* c.decisions.decideBoardSourcing({ ...stock, sheets: 175 });
      expect(onStock.jobSheetPrintedAt).toBeNull();
      expect(onStock.jobSheetVoidNote).toContain("stock sheets were chosen for its board");

      // A copy printed since has the stock sheets: processing the decision keeps it.
      yield* c.production.markJobSheetPrinted({ woNo: s.woNo });
      const same = yield* c.decisions.decideBoardSourcing({ ...stock, sheets: 175 });
      expect(same.jobSheetPrintedAt).not.toBeNull();

      const back = yield* c.decisions.returnBoardDecision({ id: sent.id, note: "Which flute?" });
      expect(back.jobSheetPrintedAt).toBeNull();
      expect(back.jobSheetVoidNote).toContain(`from 175 stock sheets of ${s.stockPartNo}`);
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
