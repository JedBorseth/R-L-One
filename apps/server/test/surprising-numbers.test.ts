import { expect } from "@effect/vitest";
import { encodeSaidYes, type IsoDate, type NeedsConfirming, SAID_YES_HEADER } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcClient } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { StockLedger } from "../src/shared/StockLedger.ts";
import { fixtures, refusedAs, rpc, signedIn, sql, suite } from "./support.ts";

/** "Is that right?" (docs/surprising-numbers.md): asked by the server, so no screen can skip it. */

const DUE = "2034-07-15" as IsoDate;

/** Sends a save as the browser does, having said yes to `questions`. */
const sayingYes =
  (...questions: ReadonlyArray<string>) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(RpcClient.withHeaders({ [SAID_YES_HEADER]: encodeSaidYes(questions) }), signedIn);

/** The question `call` is refused with. */
const question = <A, E, R>(call: Effect.Effect<A, E, R>) =>
  call.pipe(
    signedIn,
    Effect.flip,
    Effect.map((error) => {
      expect(error).toMatchObject({ _tag: "NeedsConfirming" });
      return (error as unknown as NeedsConfirming).question;
    }),
  );

const count = (table: "sales_orders" | "purchase_orders", where: string, code: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return (yield* sql`SELECT 1 FROM ${sql(table)} WHERE ${sql(where)} = ${code}`).length;
  });

suite("a number that is probably a slip", (it) => {
  const setup = Effect.gen(function* () {
    const customerCode = yield* fixtures.customer();
    const machine = yield* fixtures.machine();
    // Priced for 500 at 2.00 and 1,000 at 1.50.
    const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
    return { customerCode, spec };
  });

  it("asks about an order's quantity, saves nothing, and takes one yes", function* () {
    const { customerCode, spec } = yield* setup;
    const enter = rpc.enterSalesOrder({
      customerCode,
      lines: [{ specNo: spec.specNo, quantity: 50_000, dueOn: DUE }],
    });
    const asked = yield* question(enter);
    expect(asked).toBe(`50,000 is 50 times the most ever ordered of ${spec.specNo}, 1,000.`);
    expect(yield* count("sales_orders", "customer_code", customerCode)).toBe(0);
    // A yes to something else is no yes to this.
    yield* enter.pipe(sayingYes("ZZ another question"), Effect.flip);

    const order = yield* enter.pipe(sayingYes(asked));
    expect(order.lines.map((l) => l.quantity)).toEqual([50_000]);

    // What was agreed stands: another change to the line asks nothing.
    const lineId = order.lines[0]!.id;
    yield* rpc.updateOrderLine({ lineId, customerPo: "ZZPO-9" }).pipe(signedIn);
    yield* rpc.amendOrderLine({ lineId, quantity: 40_000 }).pipe(signedIn);
  });

  it("asks about an amended quantity, a typed price and a charge", function* () {
    const { customerCode, spec } = yield* setup;
    const order = yield* rpc
      .enterSalesOrder({
        customerCode,
        lines: [{ specNo: spec.specNo, quantity: 500, dueOn: DUE }],
      })
      .pipe(signedIn);
    const lineId = order.lines[0]!.id;
    const amend = rpc.amendOrderLine({ lineId, quantity: 50_000 });
    const more = yield* question(amend);
    expect(more).toContain("50,000 is 50 times");
    const still = yield* rpc.getSalesOrder({ orderNo: order.orderNo }).pipe(signedIn);
    expect(still.lines[0]!.quantity).toBe(500);

    const dear = yield* question(rpc.amendOrderLine({ lineId, priceOption: "set", price: 200 }));
    expect(dear).toContain("$200.00 each is 100 times the highest price");

    const charges = [{ description: "ZZ die", value: 90_000 }];
    const charge = rpc.setOrderCharges({ orderNo: order.orderNo, charges });
    const die = yield* question(charge);
    expect(die).toBe("ZZ die at $90,000.00 is a lot for one charge.");
    yield* charge.pipe(sayingYes(die));
    // The same charge beside a new, ordinary one.
    yield* rpc
      .setOrderCharges({
        orderNo: order.orderNo,
        charges: [...charges, { description: "ZZ plates", value: 300 }],
      })
      .pipe(signedIn);

    yield* amend.pipe(sayingYes(more));
  });

  it("multiplies a PO line's quantity by its price, and refuses what none could be", function* () {
    yield* setup;
    const supplierCode = yield* fixtures.supplier();
    const po = (quantity: number, price: number) =>
      rpc.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ tape", quantity, price }],
      });
    const asked = yield* question(po(4_000, 90));
    expect(asked).toBe("4,000 for ZZ tape at $90.00 each comes to $360,000.00.");
    yield* po(10_000_000, 1_000_000).pipe(
      signedIn,
      refusedAs("ValidationFailed", "too much for one line"),
    );
    expect(yield* count("purchase_orders", "supplier_code", supplierCode)).toBe(0);

    const order = yield* po(10, 4).pipe(signedIn);
    const line = order.lines[0]!;
    // Its own first figure is no record to hold it to: an ordinary one goes straight in.
    yield* rpc.updatePurchaseOrderLine({ id: line.id, quantity: 1_200, price: 90 }).pipe(signedIn);
    const grown = rpc.updatePurchaseOrderLine({ id: line.id, quantity: 400_000 });
    const more = yield* question(grown);
    expect(more).toContain("400,000 is a lot, with nothing on record to go by.");
    expect((yield* grown.pipe(sayingYes(more))).quantity).toBe(400_000);
  });

  it("asks about a date in the wrong year, once what can't be saved is refused", function* () {
    const { customerCode, spec } = yield* setup;
    const enter = rpc.enterSalesOrder({
      customerCode,
      lines: [{ specNo: spec.specNo, quantity: 500, dueOn: "2020-01-06" as IsoDate }],
    });
    const late = yield* question(enter);
    expect(late).toBe("The due date 01/06/20 has already passed.");
    expect(yield* count("sales_orders", "customer_code", customerCode)).toBe(0);
    const order = yield* enter.pipe(sayingYes(late));
    // It is late from here on: nothing else about it asks again.
    yield* rpc.updateOrderLine({ lineId: order.lines[0]!.id, customerPo: "ZZPO-8" }).pipe(signedIn);

    const bill = rpc.createManualInvoice({
      customerCode,
      invoiceDate: DUE,
      lines: [{ description: "ZZ boxes", quantity: 1, price: 5, costPrice: 1 }],
    });
    expect(yield* question(bill)).toContain("The invoice date, 07/15/34, is ");

    const supplierCode = yield* fixtures.supplier();
    const po = yield* rpc
      .createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ tape", quantity: 10, price: 4 }],
      })
      .pipe(signedIn);
    const receive = (receivedOn: IsoDate) =>
      rpc.receiveGoods({
        poNo: po.poNo,
        receivedOn,
        lines: [{ poLineId: po.lines[0]!.id, quantity: 10 }],
      });
    // A day still to come is refused, with nothing to say yes to.
    expect(yield* receive(DUE).pipe(signedIn, Effect.flip)).not.toMatchObject({
      _tag: "NeedsConfirming",
    });
  });

  it("takes an ordinary typed price on a Custom quote with only some costs in", function* () {
    const { customerCode } = yield* setup;
    // A tray read in from an old quote: its board only in words, one small cost, prices typed.
    const { quoteNo } = yield* rpc
      .createQuote({
        quoteType: "custom",
        customerCode,
        inputs: {
          dims: { L: 16, W: 12, D: 3 },
          columns: { mode: "qty", values: [500] },
          board: [{ desc: "ZZ DW kraft" }],
          tooling: [{ desc: "ZZ jig", cost: 60, billing: "absorb" }],
        },
      })
      .pipe(signedIn);
    const priced = rpc.saveQuote({ quoteNo, priceOverrides: { 500: 3.217 } });
    const saved = yield* priced.pipe(signedIn);
    expect(saved.breaks[0]!.unitPrice).toBe(3.217);
    expect(saved.breaks[0]!.calcUnitPrice).toBeLessThan(0.3);

    const slipped = rpc.saveQuote({ quoteNo, priceOverrides: { 500: 3_217 } });
    expect(yield* question(slipped)).toContain("$3,217.00 each is a lot");
  });

  it("asks about a quote's typed price, and says which number is too big", function* () {
    const { customerCode } = yield* setup;
    const quote = yield* rpc
      .createQuote({
        quoteType: "partition",
        customerCode,
      })
      .pipe(signedIn);
    const { quoteNo } = quote;
    const { quantity, calcUnitPrice } = quote.breaks[0]!;
    const typed = rpc.saveQuote({ quoteNo, priceOverrides: { [quantity]: calcUnitPrice! * 100 } });
    const asked = yield* question(typed);
    expect(asked).toMatch(/is (99|100) times the \$[\d.]+ it works out at/);
    yield* typed.pipe(sayingYes(asked));
    // Saved again for its title, it isn't asked again.
    yield* rpc.saveQuote({ quoteNo, title: "ZZ agreed" }).pipe(signedIn);

    const inputs = quote.inputs as Record<string, unknown>;
    yield* rpc
      .saveQuote({
        quoteNo,
        inputs: { ...inputs, columns: { mode: "qty", values: [99_999_999_999] } },
      })
      .pipe(
        signedIn,
        refusedAs("ValidationFailed", {
          message: "The quantity 99,999,999,999 is too big. It can be at most 10,000,000",
        }),
      );

    const withOvers = (oversPct: number) =>
      rpc.saveQuote({
        quoteNo,
        inputs: {
          ...inputs,
          orderSheets: [{ key: "long", auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct }],
        },
      });
    expect(yield* question(withOvers(80))).toContain("80% spoilage is a lot");
    // A yes doesn't make it possible.
    yield* withOvers(99_999_999).pipe(
      sayingYes("ZZ anything"),
      refusedAs("ValidationFailed", {
        message: "99,999,999% spoilage is too much. It can be at most 100%",
      }),
    );
    yield* withOvers(10).pipe(signedIn);

    // A partition quote from before the cutting was asked has a box called Overs, as boxes do.
    const { cutting: _, ...older } = inputs;
    const old = yield* rpc
      .createQuote({ quoteType: "partition", customerCode, inputs: older })
      .pipe(signedIn);
    const orderSheets = [{ key: "long", auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: 80 }];
    expect(
      yield* question(rpc.saveQuote({ quoteNo: old.quoteNo, inputs: { ...older, orderSheets } })),
    ).toContain("80% overs is a lot");
  });

  it("asks about more partitions a sheet than its layout fits, again at convert", function* () {
    const { customerCode } = yield* setup;
    const made = yield* rpc.createQuote({ quoteType: "partition", customerCode }).pipe(signedIn);
    const { quoteNo } = made;
    const inputs = made.inputs as { readonly sheet: Record<string, unknown> };
    // 12 × 10 × 10 in, 12 cells: three sets of its pieces come off 41 in of a 48 in roll.
    const withSets = (sets: number) =>
      rpc.saveQuote({
        quoteNo,
        inputs: {
          ...inputs,
          L: 12,
          W: 10,
          H: 10,
          columns: { mode: "qty", values: [1000] },
          cutting: { method: "slotted", together: true, dieTrim: 0, dies: {}, die2Cost: 0 },
          sheet: { ...inputs.sheet, rollW: 48, maxL: 41, layout: "sets", sets },
        },
      });
    yield* withSets(0).pipe(signedIn);
    const asked = yield* question(withSets(40));
    expect(asked).toBe(
      "40 whole partitions a sheet is more than the layout fits, 3: the job would run short of sheets.",
    );
    const now = yield* rpc.getQuote({ quoteNo }).pipe(signedIn);
    expect((now.inputs as typeof inputs).sheet.sets).toBe(0);

    // Kept, the sheets follow it, and saving something else asks nothing.
    yield* withSets(40).pipe(sayingYes(asked));
    yield* rpc.saveQuote({ quoteNo, title: "ZZ kept" }).pipe(signedIn);

    const convert = rpc.convertQuote({ quoteNo });
    expect(yield* question(convert)).toBe(asked);
    expect((yield* sql`SELECT 1 FROM specs WHERE customer_code = ${customerCode}`).length).toBe(1);
    const { specNo } = yield* convert.pipe(sayingYes(asked));
    const item = yield* rpc.getSpec({ specNo }).pipe(signedIn);
    expect(item.partitionPieces?.sheets.map((s) => [s.key, s.up])).toEqual([["set", 40]]);
  });

  it("asks at convert about a blank left from an earlier size", function* () {
    const { customerCode } = yield* setup;
    const made = yield* rpc.createQuote({ quoteType: "custom", customerCode }).pipe(signedIn);
    const { quoteNo } = made;
    const inputs = made.inputs as { readonly board: ReadonlyArray<Record<string, unknown>> };
    const save = (L: number) =>
      rpc
        .saveQuote({
          quoteNo,
          inputs: {
            ...inputs,
            style: "RSC",
            dims: { L, W: 10, D: 8 },
            blank: { w: 18.375, l: 45.75 },
            board: [
              { ...inputs.board[0], sheetW: 18.375, sheetL: 45.75, outs: 1, costPerSheet: 1 },
            ],
            columns: { mode: "qty", values: [1000] },
          },
        })
        .pipe(signedIn);
    // Kept with no question: the price was given on that sheet.
    yield* save(14);
    const convert = rpc.convertQuote({ quoteNo });
    const asked = yield* question(convert);
    expect(asked).toContain("18.375 × 45.75 in, and its sheet are for an earlier size");
    expect(asked).toContain("now makes a blank of 18.375 × 49.75 in");
    yield* save(12);
    const { specNo } = yield* convert.pipe(signedIn);
    expect(yield* rpc.getSpec({ specNo }).pipe(signedIn)).toMatchObject({
      blankWidth16ths: 294,
      blankLength16ths: 732,
    });
  });

  it("asks at convert about a sheet the blank doesn't fit on, of any type", function* () {
    const { customerCode } = yield* setup;
    const { quoteNo, inputs } = yield* rpc
      .createQuote({ quoteType: "slotted", customerCode })
      .pipe(signedIn);
    const save = (sheetW: number, sheetL: number) =>
      rpc
        .saveQuote({
          quoteNo,
          inputs: {
            ...(inputs as Record<string, unknown>),
            L: 20,
            W: 15,
            D: 12,
            msfOverride: 100,
            orderSheets: [{ auto: false, sheetW, sheetL, up: 1, oversPct: null }],
            columns: { mode: "qty", values: [1000] },
          },
        })
        .pipe(signedIn);
    yield* save(27.375, 71.75);
    const convert = rpc.convertQuote({ quoteNo });
    expect(yield* question(convert)).toContain("doesn't fit on the 27.375 × 71.75 sheet");
    // On one it fits it isn't asked, and goes on to the next thing: no ZZ board matches it.
    yield* save(28, 73);
    yield* convert.pipe(signedIn, refusedAs("ValidationFailed", "Pick the board to buy"));
  });

  it("asks at convert only about the quantity being made", function* () {
    const { customerCode } = yield* setup;
    const made = yield* rpc.createQuote({ quoteType: "partition", customerCode }).pipe(signedIn);
    const { quoteNo } = made;
    const inputs = made.inputs as { readonly sheet: Record<string, unknown> };
    const dieOf = (number: string) => ({ cost: 100, number });
    // Die cut by the layout, but from 5,000 on a die said to cut 40 where three fit.
    const save = rpc.saveQuote({
      quoteNo,
      inputs: {
        ...inputs,
        L: 12,
        W: 10,
        H: 10,
        dieCost: 100,
        columns: { mode: "qty", values: [1000, 5000] },
        cutting: { method: "diecut", together: true, dieTrim: 0, dies: {}, die2Cost: 0 },
        sheet: { ...inputs.sheet, rollW: 48, maxL: 41, layout: "sets", sets: 0 },
        dieProcesses: [
          { fromQty: 5000, machine: "flatbed", stripDiff: 0, up: 40, die: dieOf("ZZ2") },
        ],
      },
    });
    const asked = yield* question(save);
    expect(asked).toContain("40 whole partitions a sheet is more than the layout fits, 3:");
    yield* save.pipe(sayingYes(asked));

    expect(yield* question(rpc.convertQuote({ quoteNo, breakSeqs: [2] }))).toBe(asked);
    // Both quantities go on the item, and it is made for the first.
    const { specNo } = yield* rpc.convertQuote({ quoteNo }).pipe(signedIn);
    const item = yield* rpc.getSpec({ specNo }).pipe(signedIn);
    expect(item.qtyBreaks.map((b) => b.quantity)).toEqual([1000, 5000]);
    expect(item.partitionPieces?.sheets[0]?.up).toBeLessThanOrEqual(3);
  });

  it("asks about more blanks out of an item's sheet than it holds", function* () {
    const { customerCode } = yield* setup;
    const { specNo } = yield* rpc
      .createSpec({
        customerCode,
        description: "ZZ pad",
        blankWidth16ths: 384,
        blankLength16ths: 640,
      })
      .pipe(signedIn);
    const out = (numberOutChop: number) =>
      rpc.updateSpecVersion({
        specNo,
        versionNo: 1,
        sheetDeckle16ths: 800,
        sheetChop16ths: 1312,
        numberOutDeckle: 2,
        numberOutChop,
        sheetManual: true,
      });
    yield* out(2).pipe(signedIn);
    const asked = yield* question(out(20));
    expect(asked).toContain("40 blanks a sheet is more than the layout fits, 4:");
    expect((yield* rpc.getSpec({ specNo }).pipe(signedIn)).numberOutChop).toBe(2);
    expect((yield* out(20).pipe(sayingYes(asked))).numberOutChop).toBe(20);
    yield* rpc.updateSpecVersion({ specNo, versionNo: 1, description: "ZZ pad 2" }).pipe(signedIn);
  });

  it("asks about far more sheets than a job needs, and a yes issues them once", function* () {
    const { customerCode, spec } = yield* setup;
    const ledger = yield* StockLedger;
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const own = yield* fixtures.boardPart();
    // Cut two at a time from its own sheet, and fifteen from one twice as long and as wide.
    const big = yield* fixtures.boardPart(undefined, 1536, 2560);
    for (const board of [own, big]) {
      yield* ledger.receive({
        type: "adjustment",
        partId: board.partId,
        quantity: 9_000,
        unitCost: 1,
        reference: "ZZ test board",
      });
    }
    const job = (quantity: number) =>
      rpc.createStockWorksOrder({ partId, quantity, dueOn: DUE }).pipe(
        signedIn,
        Effect.map((made) => made.woNo),
      );
    const issued = (woNo: number) =>
      rpc.getWorksOrder({ woNo }).pipe(
        signedIn,
        Effect.map((found) => found.materialIssues.map((i) => i.quantity)),
      );

    // No board on the item: what the job needs isn't known, so there is nothing to ask.
    const unknown = yield* job(16);
    yield* rpc.issueMaterial({ woNo: unknown, partId: own.partId, quantity: 912 }).pipe(signedIn);

    yield* sql`
      UPDATE spec_versions
      SET stock_board_part_id = ${own.partId}, number_out_deckle = 2, number_out_chop = 1
      WHERE id = ${spec.specVersionId}
    `;
    // Sixteen boxes are 8 sheets, 9 with the overage.
    const woNo = yield* job(16);
    yield* rpc.issueMaterial({ woNo, partId: own.partId, quantity: 12 }).pipe(signedIn);
    const more = rpc.issueMaterial({
      woNo,
      partId: own.partId,
      quantity: 900,
      idempotencyKey: `zz-too-many-${woNo}`,
    });
    const asked = yield* question(more);
    expect(asked).toBe(`Job ${woNo} needs 9 sheets. This makes 912 issued.`);
    expect(yield* issued(woNo)).toEqual([12]);
    yield* more.pipe(sayingYes(asked));
    // The same press again, its answer lost: nothing more is issued, so nothing is asked.
    yield* more.pipe(signedIn);
    expect((yield* issued(woNo)).toSorted((a, b) => a - b)).toEqual([12, 900]);

    // Three of the big sheets, the overage included, are the whole job's: twenty are 60 of its own.
    const other = yield* job(16);
    const bigOnes = (quantity: number) =>
      rpc.issueMaterial({ woNo: other, partId: big.partId, quantity, substitute: true });
    yield* bigOnes(2).pipe(signedIn);
    expect(yield* question(bigOnes(18))).toBe(
      `Job ${other} needs 9 sheets. This makes 60 issued, counted in its own sheets.`,
    );
  });
});
