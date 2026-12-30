import { expect, layer } from "@effect/vitest";
import {
  ProductionRpcs,
  PurchasingRpcs,
  type Quote,
  QuoteRpcs,
  type QuoteTypeId,
  SalesOrderRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QuoteHandlers } from "../src/quoting/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * What a quote says and what follows from it agree: its order's total, the sheets and hours of
 * its job, and the prices of its requote. Made-up ZZ data and rates.
 *
 * `quoting-quotes.test.ts` runs these after its own, as it does the conversions: they change the
 * shared quoting settings and rate tables, in transactions that are rolled back.
 */

const TestLive = testLayer(
  Layer.mergeAll(QuoteHandlers, SalesOrderHandlers, PurchasingHandlers, ProductionHandlers),
);

/** No approval and no overs, a minimum order value, and the rates given over the placeholders. */
const quoting = (options: { minimum?: number; rates?: Readonly<Record<string, object>> } = {}) =>
  Effect.gen(function* () {
    const quotes = yield* RpcTest.makeClient(QuoteRpcs);
    yield* quotes.updateQuotingSettings({
      settings: {
        approval: { required: "off", approvers: [], autoApproveUnder: 0, minMarginPct: 0 },
        minBreakValue: options.minimum ?? 0,
        oversPct: 0,
      },
    });
    for (const [ratesKey, value] of Object.entries(options.rates ?? {})) {
      yield* quotes.setQuotingRates({ ratesKey, value: value as never });
    }
  });

const quoted = (
  quoteType: QuoteTypeId,
  inputs: (defaults: Record<string, unknown>) => object,
  priceOverrides: Record<string, number> = {},
) =>
  Effect.gen(function* () {
    const quotes = yield* RpcTest.makeClient(QuoteRpcs);
    const { quoteNo, inputs: defaults } = yield* quotes.createQuote({
      quoteType,
      customerCode: yield* fixtures.customer(),
      title: `ZZ ${zz()}`,
    });
    return yield* quotes.saveQuote({
      quoteNo,
      inputs: inputs(defaults as Record<string, unknown>) as never,
      priceOverrides,
    });
  });

/** A machine with no hourly rate on Setup, so the quoting rates' own set-up and speed are used. */
const unratedMachine = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const code = yield* fixtures.machine();
  yield* sql`UPDATE machines SET labour_rate = 0 WHERE code = ${code}`.pipe(Effect.orDie);
  return code;
});

/** The quote ordered at its first break: its jobs' hours and the sheets on Board to order. */
const ordered = (quote: Quote) =>
  Effect.gen(function* () {
    const quotes = yield* RpcTest.makeClient(QuoteRpcs);
    const production = yield* RpcTest.makeClient(ProductionRpcs);
    const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
    const { materialId } = yield* fixtures.boardPart();
    const { salesOrderNo } = yield* quotes.convertQuote({
      quoteNo: quote.quoteNo,
      supplierMaterialId: yield* fixtures.supplies(yield* fixtures.supplier(), materialId),
      order: { breakSeq: 1 },
    });
    const jobs = yield* production.listOrderLineJobs({
      orderNo: salesOrderNo!,
      asOf: "2026-12-15" as never,
    });
    const woNos = jobs.map((j) => j.woNo);
    const proposals = yield* purchasing.listJobBoardProposals({});
    const sheets = yield* Effect.forEach(woNos, (woNo) => production.getJobSheet({ woNo }));
    return {
      sheets: proposals
        .filter((p) => woNos.includes(p.worksOrderNo))
        .reduce((a, p) => a + p.sheets, 0),
      hours: sheets.flatMap((s) => s.operations).map((op) => op.estimatedHours),
    };
  });

/** The sheets and hours the quote priced at its first break. */
const priced = (quote: Quote) => {
  const [column] = (
    quote.results as {
      columns: Array<{ labourHrs: number; orderSheets: Array<{ sheets: number }> }>;
    }
  ).columns;
  return {
    sheets: column!.orderSheets.reduce((a, s) => a + s.sheets, 0),
    hours: column!.labourHrs,
  };
};

export const quoteNumbersSuite = () =>
  layer(TestLive)("a quote's numbers", (it) => {
    it.effect(
      "total to the same cent as its order",
      () =>
        rolledBack(
          Effect.gen(function* () {
            yield* quoting();
            const quotes = yield* RpcTest.makeClient(QuoteRpcs);
            const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
            // 25 × $1.005 is $25.125: half a cent, rounded up.
            const quote = yield* quoted(
              "sheeter",
              (d) => ({ ...d, columns: { mode: "qty", values: [25] } }),
              { "25": 1.005 },
            );
            const { salesOrderNo } = yield* quotes.convertQuote({
              quoteNo: quote.quoteNo,
              order: { breakSeq: 1 },
            });
            const order = yield* orders.getSalesOrder({ orderNo: salesOrderNo! });
            expect(order.lines[0]!.lineValue).toBe(25.13);
            expect(quote.breaks[0]!.total).toBe(25.13);
          }),
        ),
      60_000,
    );

    it.effect(
      "stay as sent on a requote at the prices sent, breaks at the minimum included",
      () =>
        rolledBack(
          Effect.gen(function* () {
            yield* quoting({ minimum: 2000 });
            const quotes = yield* RpcTest.makeClient(QuoteRpcs);
            const { quoteNo } = yield* quoted("slotted", (d) => ({
              ...d,
              msfOverride: 100,
              columns: { mode: "qty", values: [300, 700, 20000] },
            }));
            const sent = yield* quotes.setQuoteStatus({ quoteNo, status: "sent" });
            const offer = (quote: Quote) =>
              quote.breaks.map((b) => [b.quantity, b.unitPrice, b.total]);
            expect(offer(sent).slice(0, 2)).toEqual([
              [300, 6.6667, 2000],
              [700, 2.8571, 2000],
            ]);

            // Also when the minimum has changed since, and when the draft is saved again.
            yield* quoting({ minimum: 2500 });
            const requoted = yield* quotes.requoteQuote({
              quoteNo,
              reason: "other",
              detail: "ZZ new delivery date",
              prices: "as_sent",
            });
            expect(offer(requoted)).toEqual(offer(sent));
            const saved = yield* quotes.saveQuote({
              quoteNo: requoted.quoteNo,
              title: "ZZ later",
              priceOverrides: requoted.priceOverrides,
            });
            expect(offer(saved)).toEqual(offer(sent));
          }),
        ),
      60_000,
    );

    it.effect(
      "reach the job of a product cut several to a unit: every piece's board and time",
      () =>
        rolledBack(
          Effect.gen(function* () {
            const machineCode = yield* unratedMachine;
            yield* quoting({
              rates: {
                custom: { workcenters: [{ key: "wc_slitter", machineCode }] },
                partition: {},
              },
            });
            // 1,000 units of strips, 4 off a 40 × 48 sheet, slit at 500 sheets an hour.
            const strips = (piecesPerUnit: number) =>
              quoted("custom", (d) => ({
                ...d,
                columns: { mode: "qty", values: [1000] },
                wastePct: 0,
                board: [
                  {
                    desc: "Strips",
                    sheetW: 40,
                    sheetL: 48,
                    outs: 4,
                    piecesPerUnit,
                    costPerSheet: 1,
                    board: null,
                    msfOverride: null,
                  },
                ],
                ops: [
                  {
                    workcenterId: "wc_slitter",
                    desc: "Slit",
                    setupMin: 0,
                    runPerHr: 500,
                    basis: "sheets",
                    boardIdx: null,
                    crew: null,
                  },
                ],
              }));
            for (const [each, sheets, hours] of [
              [1, 250, 0.5],
              [2, 500, 1],
            ] as const) {
              const quote = yield* strips(each);
              expect(priced(quote), `${each} a unit`).toEqual({ sheets, hours });
              expect(yield* ordered(quote), `${each} a unit`).toEqual({ sheets, hours: [hours] });
            }

            // Three long pieces a partition and no short ones, slotted separately (no trim): 32
            // off a 48 × 80 sheet. A new quote starts die cut together (Trello card 121).
            const partition = yield* quoted("partition", (d) => ({
              ...d,
              columns: { mode: "qty", values: [1000] },
              material: "board",
              msfOverride: 100,
              cellType: "custom",
              custom: { long: 3, short: 0, manual: 0 },
              L: 12,
              W: 10,
              H: 10,
              sheet: { ...(d.sheet as object), mode: "custom", layout: "pieces" },
              cutting: { ...(d.cutting as object), method: "slotted", together: false },
            }));
            expect(priced(partition).sheets).toBe(94);
            expect((yield* ordered(partition)).sheets).toBe(94);
          }),
        ),
      60_000,
    );

    it.effect(
      "reach the job of laminated sheets: two sheets a piece through the sheeter",
      () =>
        rolledBack(
          Effect.gen(function* () {
            yield* quoting({
              rates: {
                sheeter: {
                  sheeterSetupHrs: 0.5,
                  sheeterRunPerHr: 800,
                  lamPcsHr: 400,
                  sheeterMachineCode: yield* unratedMachine,
                  laminatorMachineCode: yield* unratedMachine,
                },
              },
            });
            const sheets = (laminate: boolean) =>
              quoted("sheeter", (d) => ({
                ...d,
                columns: { mode: "qty", values: [2000] },
                laminate,
                lamPcsHr: 400,
              }));
            // Set-up 0.5 h, then 2,000 or 4,000 sheets at 800 an hour; 2,000 pieces at 400.
            const single = yield* sheets(false);
            expect(priced(single).hours).toBe(3);
            expect((yield* ordered(single)).hours).toEqual([3]);
            const laminated = yield* sheets(true);
            expect(priced(laminated).hours).toBe(10.5);
            expect((yield* ordered(laminated)).hours).toEqual([5.5, 5]);
          }),
        ),
      60_000,
    );
  });
