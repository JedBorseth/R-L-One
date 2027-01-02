import {
  businessDate,
  QuoteRpcs,
  type QuoteTypeId,
  type UpsertPriceBookInput,
} from "@rl-one/domain";
import { isRecord, mergeRates, quoteEngines } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { addDays } from "../production/Calendar.ts";
import { groupBy } from "../shared/groupBy.ts";
import type { Payloads } from "../shared/payload.ts";
import { seedUserId } from "./catalogue.ts";

/**
 * Quoting for the seed (docs/quoting.md): two made-up board price books and a dozen quotes
 * across the quote types, in every status, for the seed's customers, then several open quotes
 * each for two of them to print together. Everything goes in
 * through the quoting RPCs as the seed user. Prices come from whatever rate tables and
 * settings the database has (the engine's placeholders, or rates imported from rl-erp): the
 * seed never changes a price. It only links rate rows that name no machine to the seed's
 * machines, so a converted quote gets its route (docs/quote-to-invoice-gaps.md 1.2).
 *
 * Every price here is invented (round numbers); the books are coded `ZZSEED...`.
 */

const CAD_BOOK = "ZZSEEDCAD";
const USD_BOOK = "ZZSEEDUSD";
/** The seed's price books, for `--reset`. */
export const seedPriceBookCodes: ReadonlyArray<string> = [CAD_BOOK, USD_BOOK];

const book = (
  code: string,
  name: string,
  supplierCode: string,
  currency: "CAD" | "USD",
  step: number,
): UpsertPriceBookInput =>
  ({
    code,
    name,
    supplierCode,
    currency,
    reason: "Seed data (made up)",
    body: {
      source: "Made-up seed list: not a real supplier's prices",
      notes: "Prices are invented round numbers for the demo database.",
      tiers: [
        { key: "t1", label: "Under 10 MSF", minMsf: 0 },
        { key: "t2", label: "10 to 50 MSF", minMsf: 10 },
        { key: "t3", label: "50 MSF and up", minMsf: 50 },
      ],
      grades: [
        {
          id: "s32",
          key: "ECT32",
          label: "32 ECT",
          wall: "SW",
          flutes: ["B", "C", "E"],
          liner: "kraft",
          top: "35",
          combo: "35-26-35",
          mediums: 1,
          prices: [100, 100 - step, 100 - 2 * step],
        },
        {
          id: "s44",
          key: "ECT44",
          label: "44 ECT",
          wall: "SW",
          flutes: ["B", "C"],
          liner: "kraft",
          top: "42",
          mediums: 1,
          prices: [120, 120 - step, 120 - 2 * step],
        },
        {
          id: "d48",
          key: "ECT48",
          also: ["200#"],
          label: "48 ECT double wall",
          wall: "DW",
          flutes: ["BC", "EB"],
          liner: "kraft",
          top: "42",
          mediums: 2,
          prices: [180, 180 - step, 180 - 2 * step],
        },
      ],
      adders: [
        { id: "white", label: "White top", on: "white", perMSF: 10 },
        { id: "coated", label: "Coated white", on: "coated", perMSF: 20 },
        { id: "m33", label: "33# medium", on: "medium33", perMSF: 5, per: "medium" },
        { id: "wra", label: "Water resistant adhesive", on: "wra", perMSF: 3 },
      ],
      surcharges: [],
      sizeAdders: [{ label: "Under 12 in wide", dim: "width", under: 12, SW: 5, DW: 8 }],
      setup: [{ label: "Small order set-up", amount: 25, tiers: ["t1"] }],
    },
  }) as unknown as UpsertPriceBookInput;

const board = (bookCode: string, wall: "SW" | "DW" = "SW", flute = wall === "SW" ? "C" : "BC") => ({
  wall,
  flute,
  grade: wall === "SW" ? "ECT32" : "ECT48",
  liner: "kraft",
  upgrades: {},
  supplier: bookCode,
});

/**
 * The seed's machine for each rate row that runs on one, by rates key: the rows of a list or an
 * object by their key, or a plain machine-code field.
 */
const RATE_MACHINES: Readonly<
  Record<string, Readonly<Record<string, string | Readonly<Record<string, string>>>>>
> = {
  boxes: {
    machines: {
      sheeter: "SLIT1",
      guillotine: "SLIT1",
      slitter: "SLIT1",
      aopack: "ASSY1",
      jumbo: "FFG66",
      jumboprint: "FFG66",
      rotary: "RDC66",
      flatbed: "FDC1",
      laminator: "ASSY1",
      stapling: "STCH1",
      gluing: "GLUE1",
    },
    stripMachineCode: "ASSY1",
  },
  partition: {
    machines: {
      sheeter: "SLIT1",
      guillotine: "SLIT1",
      slotter: "SLOT1",
      rotary: "RDC66",
      flatbed: "FDC1",
    },
    manualMachineCode: "ASSY1",
    stripMachineCode: "ASSY1",
  },
  sheeter: { sheeterMachineCode: "SLIT1", laminatorMachineCode: "ASSY1" },
  lamination: { machineCode: "ASSY1" },
  kitting: { machineCode: "ASSY1" },
  custom: {
    workcenters: {
      wc_cnc: "FDC1",
      wc_laser: "FDC1",
      wc_flatbed: "FDC1",
      wc_rotary: "RDC66",
      wc_ffg: "FFG66",
      wc_slitter: "SLIT1",
      wc_stitch: "STCH1",
      wc_partition: "ASSY1",
      wc_glue: "GLUE1",
      wc_assembly: "ASSY1",
      wc_pack: "ASSY1",
    },
  },
};

const rowsIn = (value: unknown): ReadonlyArray<Record<string, unknown>> =>
  Array.isArray(value) ? value.filter(isRecord) : [];
const recordOf = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
/** A row that is there and names no machine. */
const free = (row: unknown) => isRecord(row) && typeof row.machineCode !== "string";

/**
 * Links every rate row the seed knows a machine for, and that names none, to that machine.
 * Rows that already name one (the owner's, or rl-erp's) are left as they are.
 */
const linkRateMachines = Effect.gen(function* () {
  const client = yield* RpcTest.makeClient(QuoteRpcs);
  const { rates } = yield* client.getQuotingSetup();
  let linked = 0;
  for (const [ratesKey, plan] of Object.entries(RATE_MACHINES)) {
    const engine = quoteEngines().find((e) => e.ratesKey === ratesKey);
    if (!engine) continue;
    const saved = { ...recordOf(rates[ratesKey]) };
    const now = mergeRates(engine.defaultRates(), saved) as Record<string, unknown>;
    let changed = 0;
    for (const [field, machines] of Object.entries(plan)) {
      const rows = now[field];
      if (typeof machines === "string") {
        if (!(field in now) || typeof rows === "string") continue;
        saved[field] = machines;
        changed += 1;
      } else if (Array.isArray(rows)) {
        const links = Object.entries(machines).filter(([key]) =>
          free(rowsIn(rows).find((row) => row.key === key)),
        );
        const out = [...rowsIn(saved[field])];
        for (const [key, machineCode] of links) {
          const i = out.findIndex((row) => row.key === key);
          if (i >= 0) out[i] = { ...out[i], machineCode };
          else out.push({ key, machineCode });
        }
        saved[field] = out;
        changed += links.length;
      } else {
        const out = { ...recordOf(saved[field]) };
        for (const [key, machineCode] of Object.entries(machines)) {
          if (!free(recordOf(rows)[key])) continue;
          out[key] = { ...recordOf(out[key]), machineCode };
          changed += 1;
        }
        saved[field] = out;
      }
    }
    if (changed > 0) yield* client.setQuotingRates({ ratesKey, value: saved });
    linked += changed;
  }
  return linked;
});

interface SeedQuote {
  readonly type: QuoteTypeId;
  readonly customer: string;
  readonly title: string;
  readonly daysAgo: number;
  readonly inputs: Record<string, unknown>;
  readonly customerNotes?: string;
}

const qty = (...values: ReadonlyArray<number>) => ({ mode: "qty", values });

const QUOTES: ReadonlyArray<
  SeedQuote & {
    readonly status: "draft" | "sent" | "won" | "lost";
    readonly lostReason?: string;
    readonly internalNotes?: string;
    /** Quote the second break 2% under the engine's price. */
    readonly override?: boolean;
    /** Turn the won quote into a spec. */
    readonly convert?: boolean;
  }
> = [
  {
    type: "slotted",
    customer: "ZZNORTHWD",
    title: "Pepper carton RSC",
    daysAgo: 3,
    inputs: {
      L: 19,
      W: 12,
      D: 6.5,
      flaps: "RSC",
      board: board(CAD_BOOK),
      machines: { gluing: true, jumboprint: true },
      columns: qty(1000, 2500, 5000, 10000),
    },
    status: "draft",
    internalNotes: "Waiting on the customer's artwork before sending.",
  },
  {
    type: "slotted",
    customer: "ZZMAPLERG",
    title: "Six-pack shipper HSC, double wall",
    daysAgo: 12,
    inputs: {
      L: 16,
      W: 11,
      D: 10,
      flaps: "HSC",
      board: board(CAD_BOOK, "DW"),
      machines: { gluing: true, jumbo: true },
      columns: qty(500, 1000, 2500),
    },
    status: "sent",
    customerNotes: "Price includes one colour print, customer supplies plates.",
    override: true,
  },
  {
    type: "pad",
    customer: "ZZSUNFLD",
    title: "Layer pads 40 × 48",
    daysAgo: 40,
    inputs: { L: 40, W: 48, board: board(CAD_BOOK) },
    status: "won",
    convert: true,
  },
  {
    type: "tray",
    customer: "ZZGRANITE",
    title: "Display tray",
    daysAgo: 55,
    inputs: { L: 15, W: 11, D: 3, board: board(CAD_BOOK, "SW", "B") },
    status: "lost",
    lostReason: "PRICE",
  },
  {
    type: "diecut",
    customer: "ZZIRONWD",
    title: "Die-cut mailer",
    daysAgo: 20,
    inputs: { L: 10, W: 8, D: 3, dcShape: "mailer", board: board(CAD_BOOK, "SW", "B") },
    status: "sent",
  },
  {
    type: "wrap",
    customer: "ZZTIMBERL",
    title: "Five-panel wrap, US board",
    daysAgo: 8,
    inputs: { L: 24, W: 16, D: 6, board: board(USD_BOOK) },
    status: "draft",
  },
  {
    type: "partition",
    customer: "ZZHARBOR",
    title: "12-cell chipboard partition",
    daysAgo: 30,
    inputs: { L: 12, W: 9, H: 10, cellType: "12 cell - 3 x 4", material: "chip" },
    status: "won",
  },
  {
    type: "partition",
    customer: "ZZCOPPERK",
    title: "24-cell corrugated partition",
    daysAgo: 6,
    inputs: {
      L: 16,
      W: 11,
      H: 9,
      cellType: "24 cell - 4 x 6",
      material: "board",
      board: board(CAD_BOOK),
      slotter: true,
      sheeter: true,
    },
    status: "draft",
  },
  {
    type: "sheeter",
    customer: "ZZQUILLPR",
    title: "Chipboard sheets 30 × 40",
    daysAgo: 15,
    inputs: { sheetW: 30, sheetL: 40, costPerTon: 1000, weightPerMSF: 100 },
    status: "sent",
  },
  {
    type: "pad",
    customer: "ZZQUILLPR",
    title: "Chipboard pads 11 × 12, off the roll",
    daysAgo: 13,
    inputs: {
      L: 11,
      W: 12,
      rollStock: { material: "40pt chip", costPerTon: 1000, weightPerMSF: 110, cut: "sheeted" },
    },
    status: "sent",
  },
  {
    type: "custom",
    customer: "ZZFOXGLOV",
    title: "Point-of-sale display",
    daysAgo: 25,
    inputs: {
      style: "Display",
      dims: { L: 20, W: 14, D: 60 },
      board: [
        {
          desc: "Display body",
          sheetW: 48,
          sheetL: 96,
          outs: 1,
          piecesPerUnit: 1,
          costPerSheet: null,
          board: board(CAD_BOOK),
          msfOverride: null,
        },
      ],
      ops: [
        {
          workcenterId: "wc_cnc",
          desc: "CNC cut",
          setupMin: 15,
          runPerHr: 20,
          basis: "sheets",
          boardIdx: 0,
          crew: null,
        },
        {
          workcenterId: "wc_assembly",
          desc: "Hand assembly",
          setupMin: 10,
          runPerHr: 30,
          basis: "units",
          boardIdx: null,
          crew: null,
        },
      ],
      extras: [{ desc: "Printed header card", cost: 0.5, per: "unit", markup: true }],
      tooling: [],
      columns: qty(50, 100, 250),
    },
    status: "lost",
    lostReason: "LEADTIME",
  },
  {
    type: "kitting",
    customer: "ZZPRAIRIE",
    title: "Gift set kitting",
    daysAgo: 4,
    inputs: {
      desc: "Two jars and a card into a printed carton",
      lines: [
        {
          id: "k1",
          task: "Pack and close",
          people: 2,
          rate: 25,
          basis: "perHr",
          speed: 120,
          minPer: 0,
          hours: 0,
          setupMin: 15,
        },
      ],
      costs: [{ id: "c1", desc: "Shrink band", amount: 0.1, per: "kit" }],
    },
    status: "won",
  },
  {
    type: "lamination",
    customer: "ZZORCHARD",
    title: "Laminated produce bin",
    daysAgo: 2,
    inputs: {
      L: 22,
      W: 15,
      D: 12,
      outer: { board: board(CAD_BOOK) },
      inner: { board: board(CAD_BOOK, "SW", "B") },
    },
    status: "draft",
  },
];

/**
 * Several open quotes each for two customers, so a customer's copy with several quotes on it
 * (`/quotes/print`, "Print together") has something to show. Each has several quantity
 * breaks. `state`:
 * - `draft`: a draft that can go to the customer;
 * - `approved`: a draft approved for the customer (see `approveForDemo`);
 * - `sent`: approved where approval applies, then marked sent;
 * - `waiting`: submitted for approval and left waiting, where approval applies (a plain draft
 *   otherwise), to show a quote that can't go on the copy yet.
 */
const PRINT_TOGETHER: ReadonlyArray<
  SeedQuote & { readonly state: "draft" | "approved" | "sent" | "waiting" }
> = [
  {
    type: "slotted",
    customer: "ZZNORTHWD",
    title: "Spice jar shipper RSC",
    daysAgo: 5,
    inputs: {
      L: 14,
      W: 10,
      D: 8,
      flaps: "RSC",
      board: board(CAD_BOOK),
      machines: { gluing: true },
      columns: qty(1000, 2500, 5000, 10000),
    },
    state: "sent",
    customerNotes: "Plain brown, glued joint.",
  },
  {
    type: "pad",
    customer: "ZZNORTHWD",
    title: "Layer pads 40 × 48",
    daysAgo: 5,
    inputs: { L: 40, W: 48, board: board(CAD_BOOK), columns: qty(500, 1000, 2500) },
    state: "approved",
  },
  {
    type: "tray",
    customer: "ZZNORTHWD",
    title: "Counter display tray",
    daysAgo: 4,
    inputs: {
      L: 12,
      W: 9,
      D: 3,
      board: board(CAD_BOOK, "SW", "B"),
      columns: qty(1000, 2500, 5000),
    },
    state: "draft",
  },
  {
    type: "slotted",
    customer: "ZZNORTHWD",
    title: "Bulk shipper HSC, double wall",
    daysAgo: 2,
    inputs: {
      L: 24,
      W: 16,
      D: 16,
      flaps: "HSC",
      board: board(CAD_BOOK, "DW"),
      machines: { gluing: true, jumbo: true },
      columns: qty(250, 500, 1000),
    },
    state: "waiting",
  },
  {
    type: "diecut",
    customer: "ZZMAPLERG",
    title: "Gift box mailer",
    daysAgo: 9,
    inputs: {
      L: 9,
      W: 6,
      D: 2,
      dcShape: "mailer",
      board: board(CAD_BOOK, "SW", "E"),
      columns: qty(1000, 2500, 5000, 10000),
    },
    state: "sent",
  },
  {
    type: "pad",
    customer: "ZZMAPLERG",
    title: "Bottle divider pads 16 × 11",
    daysAgo: 7,
    inputs: { L: 16, W: 11, board: board(CAD_BOOK), columns: qty(2500, 5000, 10000) },
    state: "approved",
  },
  {
    type: "slotted",
    customer: "ZZMAPLERG",
    title: "Four-pack carrier RSC",
    daysAgo: 3,
    inputs: {
      L: 11,
      W: 8,
      D: 7,
      flaps: "RSC",
      board: board(CAD_BOOK, "SW", "B"),
      machines: { gluing: true, jumboprint: true },
      columns: qty(2500, 5000, 10000),
    },
    state: "draft",
    customerNotes: "One colour print, plates supplied by the customer.",
  },
];

/**
 * Approves a quote for the demo where the settings make it need approval. The seed signs in
 * as itself, and is never one of the approvers the settings name (the seed never changes
 * them), so it can't approve through `decideQuote`: it records the approval the way
 * `decideQuote` does, as the seed user, with a note saying so.
 */
const approveForDemo = Effect.fn("seed.approveForDemo")(function* (quoteNo: number) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE quotes SET approval_status = 'approved', updated_by = ${seedUserId}, updated_at = now()
    WHERE quote_no = ${quoteNo}
  `;
  yield* sql`
    INSERT INTO quote_events (quote_id, action, note, created_by)
    SELECT id, 'approved', 'Seed: approved for the demo data', ${seedUserId}
    FROM quotes WHERE quote_no = ${quoteNo}
  `;
});

/** "draft 3, sent 2" */
const tally = (states: ReadonlyArray<string>) =>
  [...groupBy(states, (state) => state)]
    .map(([state, { length }]) => `${state} ${length}`)
    .join(", ");

const NOTES_DOC = [
  { id: "n1", type: "h2" as const, text: "What the customer asked for" },
  { id: "n2", type: "bullet" as const, text: "Stacks five high on a pallet" },
  { id: "n3", type: "todo" as const, text: "Confirm the print colour", checked: false },
];

/**
 * Loads the quoting seed through the quoting RPCs. The seed's customers and suppliers must
 * exist. A quote needing approval (only when the settings name approvers) is submitted, not
 * sent: the seed never changes the approval settings.
 */
export const loadQuotingSeed = Effect.gen(function* () {
  const client = yield* RpcTest.makeClient(QuoteRpcs);
  const today = businessDate();

  const linked = yield* linkRateMachines;
  if (linked > 0) yield* Effect.log(`Quoting rates: ${linked} steps linked to the seed's machines`);
  yield* client.upsertPriceBook(book(CAD_BOOK, "ZZ Seed Board (CAD)", "ZZPINEMIL", "CAD", 10));
  yield* client.upsertPriceBook(book(USD_BOOK, "ZZ Seed Board (USD)", "ZZNORGATE", "USD", 5));

  const create = (q: SeedQuote) =>
    client.createQuote({
      quoteType: q.type,
      customerCode: q.customer,
      title: q.title,
      inputs: q.inputs,
    });
  const save = (
    quoteNo: number,
    { daysAgo, customerNotes }: SeedQuote,
    more: Partial<Payloads<typeof QuoteRpcs>["saveQuote"]> = {},
  ) =>
    client.saveQuote({
      quoteNo,
      quoteDate: addDays(today, -daysAgo),
      ...(customerNotes && { customerNotes }),
      ...more,
    });

  const statuses: Array<string> = [];
  let submitted = false;
  for (const q of QUOTES) {
    const created = yield* create(q);
    const { quoteNo } = created;
    const second = created.breaks[1];
    const { needsApproval } = yield* save(quoteNo, q, {
      ...(q.internalNotes && { internalNotes: q.internalNotes }),
      ...(q.type === "slotted" && { notesDoc: NOTES_DOC }),
      ...(q.override &&
        second?.calcUnitPrice && {
          priceOverrides: {
            [String(second.quantity)]: Math.floor(second.calcUnitPrice * 0.98 * 1000) / 1000,
          },
        }),
    });
    let status: string = "draft";
    if (q.status === "lost") {
      if (!needsApproval) yield* client.setQuoteStatus({ quoteNo, status: "sent" });
      yield* client.setQuoteStatus({
        quoteNo,
        status: "lost",
        ...(q.lostReason && { lostReasonCode: q.lostReason }),
        note: "Seed: the customer went elsewhere",
      });
      status = "lost";
    } else if (q.status !== "draft" && needsApproval) {
      status = submitted ? "draft (needs approval)" : "draft (submitted for approval)";
      if (!submitted) {
        yield* client.submitQuote({ quoteNo, note: "Seed: please check the margin" });
      }
      submitted = true;
    } else if (q.status !== "draft") {
      yield* client.setQuoteStatus({ quoteNo, status: "sent" });
      if (q.status === "won") yield* client.setQuoteStatus({ quoteNo, status: "won" });
      status = q.status;
      if (q.convert) status = `won (item ${(yield* client.convertQuote({ quoteNo })).specNo})`;
    }
    statuses.push(status);
    const { columns } = (created.results ?? {}) as { readonly columns?: unknown };
    if (Array.isArray(columns) && columns.length === 0) {
      yield* Effect.logWarning(`Quote ${created.reference} (${q.type}) has no prices`);
    }
  }
  yield* Effect.log(`Quoting: 2 price books, ${QUOTES.length} quotes (${tally(statuses)})`);

  const states: Array<string> = [];
  for (const q of PRINT_TOGETHER) {
    const { quoteNo } = yield* create(q);
    const { needsApproval } = yield* save(quoteNo, q);
    let state = "draft";
    if (needsApproval) {
      yield* client.submitQuote({ quoteNo, note: "Seed: ready for the customer" });
      state = "waiting for approval";
      if (q.state !== "waiting") {
        yield* approveForDemo(quoteNo);
        state = "approved";
      }
    }
    if (q.state === "sent") {
      yield* client.setQuoteStatus({ quoteNo, status: "sent" });
      state = "sent";
    }
    states.push(state);
  }
  const buyers = new Set(PRINT_TOGETHER.map((q) => q.customer));
  yield* Effect.log(
    `Quoting: ${PRINT_TOGETHER.length} more open quotes for ${buyers.size} customers ` +
      `to print together (${tally(states)})`,
  );
});
