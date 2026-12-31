import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noteLiveChange } from "../src/lib/live-queries.ts";
import { customersListKey } from "../src/rpc/customers.ts";
import { morningNumbersQuery, onStopCustomersAtom } from "../src/rpc/dashboard.ts";
import { despatchKey } from "../src/rpc/despatch.ts";
import { companyKey, invoiceSummaryAtom, invoicesKey } from "../src/rpc/invoices.ts";
import { orderBookSummaryQuery } from "../src/rpc/orders.ts";
import { productionKey } from "../src/rpc/production.ts";
import { purchasingKey, supplierOnTimeQuery } from "../src/rpc/purchasing.ts";
import { quotesKey } from "../src/rpc/quotes.ts";
import { RlOneClient } from "../src/rpc-client.ts";

/**
 * How often the Overview asks the server again, through the real client and the queries the
 * screens use, with a made-up server and clock.
 */

const TODAY = "2033-03-10";

const deliveries = {
  received: 0,
  judged: 0,
  onTime: 0,
  overdue: 0,
  rate: null,
  avgDaysLate: null,
  avgDaysToDeliver: null,
};
const queue = { count: 0, total: 0, oldestDays: null };

/** What the made-up server answers, as it goes over the wire. */
const answers: Record<string, (payload: Record<string, unknown>) => unknown> = {
  supplierOnTime: () => ({
    from: "2033-02-01",
    thisMonth: deliveries,
    lastMonth: deliveries,
    suppliers: [],
  }),
  morningNumbers: () => ({
    onTime: null,
    downtime: { from: TODAY, hours: 0, stops: 0, topReason: null, worstMachine: null },
    quotesWon: null,
    efficiency: {
      from: TODAY,
      to: TODAY,
      operations: 0,
      standardHours: 0,
      actualHours: 0,
      rate: null,
    },
    revenuePerLabourHour: null,
    redos: null,
  }),
  invoiceSummary: () => ({
    months: [],
    lastMonthToDate: 0,
    toIssue: queue,
    awaitingPosting: queue,
    thisMonthByType: [],
    topCustomers: [],
  }),
  orderBookSummary: () => ({
    months: [],
    open: { count: 0, outstandingValue: 0, customers: 0 },
    late: { count: 0, oldest: [] },
    dueThisWeek: 0,
    overdueLines: { count: 0, value: 0 },
  }),
  deleteQuote: () => null,
  // Two pages, one customer each.
  pageCustomers: ({ after }) => ({
    rows: [customer(after === undefined ? "ZZSTOP1" : "ZZSTOP2")],
    next: after === undefined ? "zz-page-2" : null,
  }),
};

const customer = (code: string) => ({
  code,
  name: `ZZ ${code}`,
  accountType: "customer",
  pipelineStage: null,
  addressLines: [],
  city: "",
  region: "",
  country: "CA",
  postcode: "",
  phone: "",
  repCode: null,
  creditStatus: "on_stop",
  cashAccount: false,
  taxCode: null,
  taxProblem: null,
  taxNumber: "",
  currencyCode: "CAD",
  paymentTerms: "",
  creditLimit: 0,
  houseAccount: false,
  areaCode: null,
  classificationCode: null,
  marketCode: null,
  sectorCode: null,
  inactive: false,
  lastContactOn: null,
  nextFollowUpOn: null,
  createdAt: "2033-01-01T00:00:00.000Z",
});

/** Every call the client has made, by RPC. */
let calls: Array<{ readonly tag: string; readonly payload: Record<string, unknown> }> = [];
const count = (tag: string) => calls.filter((c) => c.tag === tag).length;

const fakeFetch = async (_url: unknown, init?: RequestInit) => {
  const body = await new Response(init?.body).text();
  const lines = body
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line))
    .filter((message) => message._tag === "Request")
    .map((request) => {
      calls.push({ tag: request.tag, payload: request.payload });
      const value = answers[request.tag]!(request.payload);
      return JSON.stringify({
        _tag: "Exit",
        requestId: request.id,
        exit: { _tag: "Success", value },
      });
    });
  return new Response(`${lines.join("\n")}\n`, {
    headers: { "content-type": "application/ndjson" },
  });
};

let registry: AtomRegistry.AtomRegistry;
beforeEach(() => {
  calls = [];
  vi.useFakeTimers();
  vi.stubGlobal("location", new URL("https://zz.example/"));
  vi.stubGlobal("fetch", fakeFetch);
  registry = AtomRegistry.make();
});
afterEach(() => {
  registry.dispose();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const mount = (atom: Atom.Atom<unknown>) => registry.subscribe(atom, () => {}, { immediate: true });

const slowQueries = [
  ["supplierOnTime", () => supplierOnTimeQuery(TODAY), [purchasingKey]],
  [
    "morningNumbers",
    () => morningNumbersQuery(TODAY),
    [productionKey, despatchKey, invoicesKey, quotesKey, companyKey],
  ],
] as const;

describe("the Overview's slow figures", () => {
  it("are fetched again at most every 30 seconds while others keep changing things", async () => {
    for (const [, query] of slowQueries) mount(query());
    mount(orderBookSummaryQuery(TODAY, 12));
    mount(invoiceSummaryAtom(TODAY));
    await vi.advanceTimersByTimeAsync(1_000);
    for (const [tag, query] of slowQueries) {
      const shown: Atom.Atom<unknown> = query();
      expect(registry.get(shown), tag).toMatchObject({ _tag: "Success" });
      expect(count(tag), tag).toBe(1);
    }
    calls = [];

    // Five minutes with a change every five seconds.
    for (let i = 0; i < 60; i++) {
      noteLiveChange();
      await vi.advanceTimersByTimeAsync(5_000);
    }
    const refetches = Object.fromEntries(
      [...slowQueries.map(([tag]) => tag), "orderBookSummary", "invoiceSummary"].map((tag) => [
        tag,
        count(tag),
      ]),
    );
    for (const [tag] of slowQueries) {
      expect(refetches[tag], tag).toBeGreaterThanOrEqual(9);
      expect(refetches[tag], tag).toBeLessThanOrEqual(10);
    }
    // Late orders and what is due this week still follow every change, and so do the invoices to
    // issue and post: the same screens show live counts of those beside them.
    expect(refetches.orderBookSummary).toBeGreaterThanOrEqual(59);
    expect(refetches.invoiceSummary).toBeGreaterThanOrEqual(59);

    // The last change is caught up with, not dropped.
    calls = [];
    await vi.advanceTimersByTimeAsync(31_000);
    for (const [tag] of slowQueries) expect(count(tag), tag).toBe(1);
  });

  for (const [tag, query, keys] of slowQueries) {
    it(`${tag} is fetched again at once after the user's own change`, async () => {
      mount(query());
      await vi.advanceTimersByTimeAsync(1_000);
      expect(count(tag)).toBe(1);
      const change = RlOneClient.mutation("deleteQuote");
      const save = async (reactivityKeys: ReadonlyArray<string>) => {
        registry.set(change, { payload: { quoteNo: 1 }, reactivityKeys } as never);
        await vi.advanceTimersByTimeAsync(100);
      };
      registry.mount(change);
      for (const [i, key] of keys.entries()) {
        await save([key]);
        expect(count(tag), key).toBe(i + 2);
      }
      // Something it does not depend on leaves it alone.
      await save(["zz-unrelated"]);
      expect(count("deleteQuote")).toBe(keys.length + 1);
      expect(count(tag)).toBe(keys.length + 1);
    });
  }
});

describe("the on-stop customers", () => {
  it("are asked for by status, every page of them", async () => {
    mount(onStopCustomersAtom);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls.map((c) => c.payload)).toEqual([
      { creditStatuses: ["on_stop"], inactive: false, limit: 500 },
      { creditStatuses: ["on_stop"], inactive: false, limit: 500, after: "zz-page-2" },
    ]);
    const result = registry.get(onStopCustomersAtom);
    if (!AsyncResult.isSuccess(result)) throw new Error("not loaded");
    expect(result.value.map((c) => c.code)).toEqual(["ZZSTOP1", "ZZSTOP2"]);
  });

  it("are fetched again at once when the user changes a customer", async () => {
    mount(onStopCustomersAtom);
    await vi.advanceTimersByTimeAsync(1_000);
    calls = [];
    const change = RlOneClient.mutation("deleteQuote");
    registry.mount(change);
    registry.set(change, {
      payload: { quoteNo: 1 },
      reactivityKeys: [customersListKey],
    } as never);
    await vi.advanceTimersByTimeAsync(100);
    expect(count("pageCustomers")).toBe(2);
  });
});
