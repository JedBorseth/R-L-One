import type {
  DespatchableLine,
  Machine,
  MachineJob,
  OutstandingOrderLine,
  ScheduledOperation,
  StocktakeDetail,
} from "@rl-one/domain";
import type { BalanceListPrint } from "../../src/components/pdf/report/balance-list-pdf.tsx";
import type { MorningPrint } from "../../src/components/pdf/report/morning-pdf.tsx";
import type {
  MachineJobsPrint,
  WorkToPrint,
} from "../../src/components/pdf/report/production-lists.tsx";
import type { StocktakePrint } from "../../src/components/pdf/report/stocktake-pdf.tsx";
import {
  outstandingColumns as c,
  outstandingKey,
} from "../../src/components/report/order-report.tsx";
import type { ReportColumn, ReportGrouping } from "../../src/components/report/report.tsx";
import { printTable, type ReportPrint } from "../../src/components/report/report-print.ts";
import { dateTime, formatMoney } from "../../src/lib/format.ts";

/**
 * Made-up data (ZZ codes only) for render-reports.tsx: what each report and list screen would
 * have loaded. Never put real data here: the repository is public.
 */

const customers = [
  ["ZZACME", "ZZ Acme Produce Co-op"],
  ["ZZBERRY", "ZZ Berry Farms Ltd."],
  ["ZZCRATE", "ZZ Crate & Carton Supply"],
  ["ZZDAIRY", "ZZ Valley Dairy Distributors"],
  ["ZZEGG", "ZZ Fraser Egg Graders"],
  ["ZZFISH", "ZZ Coastal Fish Packers"],
] as const;

const descriptions = [
  "RSC 12 x 10 x 8 32ECT Kraft",
  "Die-cut tray 24 x 16 x 4 with vent holes",
  "HSC 18 x 12 x 10 44ECT 2-colour print",
  "Pad 23 x 15 C-flute",
  "Partition set 4 x 6 cell",
  "Bliss box 20 x 14 x 9 printed one side, waxed",
  "FOL 30 x 20 x 12 BC double wall",
];

/** A repeatable sequence, so every run draws the same document. */
const seq = (i: number, mod: number) => (i * 7919 + 13) % mod;

const isoPlus = (base: string, days: number) => {
  const d = new Date(`${base}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const outstandingLines: ReadonlyArray<OutstandingOrderLine> = Array.from({ length: 72 }, (_, i) => {
  const [code, name] = customers[seq(i, customers.length)]!;
  const quantity = (1 + seq(i, 40)) * 250;
  const despatched = i % 4 === 0 ? Math.round(quantity * 0.4) : 0;
  const outstanding = quantity - despatched;
  return {
    lineId: 1000 + i,
    orderNo: 52000 + Math.floor(i / 2),
    lineNo: 1 + (i % 2),
    orderDate: isoPlus("2026-11-02", seq(i, 30)),
    dueOn: isoPlus("2026-12-01", Math.floor(i / 2)),
    customerCode: code,
    customerName: name,
    customerPo: i % 5 === 0 ? "" : `ZZPO-${4100 + seq(i, 900)}`,
    orderType: "normal",
    partId: 500 + i,
    partNo: `ZZ${String(1000 + seq(i, 9000)).padStart(4, "0")}`,
    specNo: null,
    versionNo: null,
    description: descriptions[seq(i, descriptions.length)]!,
    quantity,
    despatchedQty: despatched,
    outstandingQty: outstanding,
    price: 0.85,
    priceUnitCode: "EA",
    outstandingValue: Math.round(outstanding * (0.4 + seq(i, 90) / 100) * 100) / 100,
    freeStock: i % 3 === 0 ? seq(i, 2000) : 0,
    worksOrderNo: i % 6 === 5 ? null : 81000 + i,
    worksOrderStatus: null,
    routing: [],
  } as unknown as OutstandingOrderLine;
});

const outstandingAll: ReadonlyArray<ReportColumn<OutstandingOrderLine>> = [
  c.due,
  c.ordered,
  c.customerPo,
  c.order,
  c.customer,
  c.customerName,
  c.part,
  c.description,
  c.quantity,
  c.despatched,
  c.outstanding,
  c.freeStock,
  c.value,
  c.job,
];

const byCustomer: ReportGrouping<OutstandingOrderLine> = {
  key: (l) => l.customerCode,
  label: (rows) => `${rows[0]!.customerCode} ${rows[0]!.customerName}`,
};

const steps = [
  undefined,
  { no: 1, of: 2, state: "current", waitsFor: null },
  { no: 2, of: 3, state: "later", waitsFor: { no: 1, machineCode: "ZZCORR" } },
  { no: 2, of: 2, state: "started", waitsFor: { no: 1, machineCode: "ZZDIE" } },
] as const;

const machineJobs: ReadonlyArray<MachineJob> = Array.from({ length: 34 }, (_, i) => {
  const [, name] = customers[seq(i, customers.length)]!;
  const planned = (2 + seq(i, 30)) * 500;
  const booked = i % 3 === 0 ? Math.round(planned * 0.3) : 0;
  return {
    operationId: 9000 + i,
    woNo: 81200 + i,
    seq: 10 * (1 + (i % 3)),
    machineCode: "ZZFLX",
    operationCode: null,
    plannedOn: isoPlus("2026-12-22", Math.floor(i / 4)),
    sequenceOnDay: (i % 4) + 1,
    jobDueOn: isoPlus("2026-12-28", Math.floor(i / 3)),
    jobStatus: "released",
    jobSheetPrinted: i % 7 !== 3,
    orderNo: i % 9 === 8 ? null : 52100 + i,
    lineNo: i % 9 === 8 ? null : 1,
    customerCode: null,
    customerName: i % 9 === 8 ? null : name,
    customerPo: i % 4 === 1 ? "" : `ZZPO-${5100 + seq(i, 800)}`,
    customerRef: i % 3 === 2 ? "" : `ZZREF-${200 + i}`,
    partNo: `ZZ${String(1000 + seq(i + 3, 9000)).padStart(4, "0")}`,
    description: descriptions[seq(i + 1, descriptions.length)]!,
    orderQty: planned,
    plannedQty: planned,
    loadedQty: i % 7 === 3 ? 0 : planned,
    bookedQty: booked,
    remainingQty: planned - booked,
    bookable: i % 7 !== 3 && i % 5 !== 4,
    estimatedHours: 0.5 + seq(i, 40) / 10,
    ...(steps[i % 4] ? { step: steps[i % 4] } : {}),
    sample: i === 6 ? { sampleNo: 2 } : null,
  } as unknown as MachineJob;
});

const board = (i: number) =>
  i % 5 === 4
    ? null
    : {
        state: i % 3 === 0 ? "held" : "ordered",
        source: i % 2 === 0 ? "stock" : "mill",
        grade: ["32ECT K", "44ECT K", "200# W", "BC 275#"][i % 4],
        fluteCode: ["C", "B", "E", "BC"][i % 4],
        partNo: null,
        supplierCode: null,
        supplierName: null,
        poNo: i % 2 === 1 ? 4300 + i : null,
        dueOn: i % 2 === 1 ? isoPlus("2026-12-30", i % 4) : null,
        sheetsRequired: 400,
        sheetWidth16ths: null,
        sheetLength16ths: null,
        onOrderQty: i % 2 === 1 ? 400 : 0,
        heldQty: i % 3 === 0 ? 400 : 0,
        issuedQty: 0,
        stockQty: i % 2 === 0 ? 650 : 0,
        locations: i % 3 === 0 ? ["ZZWHSE", "ZZBAY2"] : [],
        inStock: i % 3 === 0 || i % 2 === 0,
      };

const operation = (machine: string, i: number): ScheduledOperation =>
  ({
    ...machineJobs[i]!,
    machineCode: i % 6 === 5 ? "ZZFLX2" : machine,
    plannedOn: "2026-12-30",
    dateLocked: false,
    completedAt: null,
    late: false,
    board: board(i),
  }) as unknown as ScheduledOperation;

const stocktakeLines = Array.from({ length: 40 }, (_, i) => {
  const sheetNo = i < 36 ? 1 + Math.floor(i / 12) : null;
  const book = 50 * (1 + seq(i, 30));
  const counted = i % 5 === 3 ? null : book + (i % 7 === 0 ? -25 : i % 11 === 0 ? 50 : 0);
  const variance = counted === null ? null : counted - book;
  const unitCost = 0.2 + seq(i, 300) / 100;
  return {
    id: 7000 + i,
    partId: 600 + i,
    partNo: `ZZ${String(2000 + seq(i + 5, 7000)).padStart(4, "0")}`,
    kind: "finished",
    description: descriptions[seq(i + 2, descriptions.length)]!,
    unitCode: "EA",
    customerCode: "ZZACME",
    customerRef: i % 4 === 0 ? null : `ZZREF-${300 + i}`,
    locationCode: `ZZBAY${1 + Math.floor((i % 36) / 12)}`,
    sheetNo,
    bookQty: book,
    currentQty: i % 13 === 4 ? book - 100 : book,
    countedQty: counted,
    width16ths: null,
    length16ths: null,
    missedPallets: 0,
    counts: counted === null ? 0 : 1 + (i % 2),
    variance,
    unitCost,
    countedValue: counted === null ? null : Math.round(counted * unitCost * 100) / 100,
    varianceValue: variance === null ? null : Math.round(variance * unitCost * 100) / 100,
    lastCountedAt:
      counted === null
        ? null
        : new Date(`2026-12-28T${String(8 + (i % 8)).padStart(2, "0")}:15:00-07:00`),
    lastCountedBy: counted === null ? null : ["ZZ Counter A", "ZZ Counter B"][i % 2],
    addedDuringCount: sheetNo === null,
    postedDelta: null,
  };
});

const stocktake = {
  id: 41,
  description: "ZZ Year-end count",
  scope: "finished",
  locationCode: null,
  customerCode: null,
  status: "counting",
  frozenAt: new Date("2026-12-28T07:00:00-07:00"),
  createdBy: "ZZ Supervisor",
  postedAt: null,
  postedBy: null,
  lineCount: stocktakeLines.length,
  countedLines: stocktakeLines.filter((l) => l.countedQty !== null).length,
  varianceLines: stocktakeLines.filter((l) => l.variance !== null && l.variance !== 0).length,
  varianceValue: stocktakeLines.reduce((s, l) => s + (l.varianceValue ?? 0), 0),
  bookValue: stocktakeLines.reduce((s, l) => s + l.bookQty * l.unitCost, 0),
  countedValue: stocktakeLines.reduce((s, l) => s + (l.countedValue ?? 0), 0),
  counters: 2,
  sheets: 3,
  linesPerSheet: 12,
  lines: stocktakeLines,
} as unknown as StocktakeDetail;

const workToLists = [
  {
    code: "ZZFLX",
    description: "ZZ Flexo folder-gluer",
    operations: Array.from({ length: 12 }, (_, i) => operation("ZZFLX", i)),
  },
  {
    code: "ZZDIE",
    description: "ZZ Rotary die cutter",
    operations: Array.from({ length: 7 }, (_, i) => operation("ZZDIE", i + 12)),
  },
];

/** The line under the title, as the screen builds it. */
const STOCKTAKE_DESCRIPTION = `ZZ Year-end count · Finished parts · Every location · Frozen ${dateTime(stocktake.frozenAt)} by ZZ Supervisor`;

const byCustomerColumns = [
  c.due,
  c.customerPo,
  c.order,
  c.part,
  c.description,
  c.quantity,
  c.despatched,
  c.outstanding,
  c.value,
];

/** A wide made-up report: more columns than a landscape page holds at full size. */
interface WideRow {
  readonly id: number;
  readonly values: ReadonlyArray<number>;
  readonly name: string;
  readonly note: string;
}

const wideRows: ReadonlyArray<WideRow> = Array.from({ length: 30 }, (_, i) => ({
  id: i,
  name: customers[seq(i, customers.length)]?.[1] ?? "",
  note: descriptions[seq(i, descriptions.length)] ?? "",
  values: Array.from({ length: 14 }, (_, j) => (seq(i + j, 90) + 1) * 137.5),
}));

const wideColumns: ReadonlyArray<ReportColumn<WideRow>> = [
  { header: "Customer", value: (r) => r.name },
  { header: "Note", value: (r) => r.note, className: "whitespace-normal" },
  ...Array.from({ length: 14 }, (_, j) => ({
    header: `Week ${j + 1}`,
    value: (r: WideRow) => r.values[j] ?? 0,
    numeric: true,
    format: (v: number) => formatMoney(v),
    total: "sum" as const,
  })),
];

const balanceLines = outstandingLines.slice(0, 9).map((l, i) => ({
  key: String(l.lineId),
  line: {
    ...l,
    salesOrderLineId: l.lineId,
    callOffId: null,
    callOffSeq: i === 3 ? 2 : null,
    customerRef: i % 3 === 0 ? "" : `ZZREF-${400 + i}`,
    outstanding: l.outstandingQty,
    deliveryAddressId: null,
    deliveryAddressNumber: null,
    city: "Testville",
  } as unknown as DespatchableLine,
  despatch: i % 2 === 0 ? l.outstandingQty : Math.round(l.outstandingQty / 2),
}));

const morningMachines = [
  ["ZZCORR", "ZZ Corrugator", "CORR"],
  ["ZZFLX", "ZZ Flexo folder-gluer", "PRINT"],
  ["ZZDIE", "ZZ Rotary die cutter", "DIE"],
  ["ZZPLAT", "ZZ Platen", "DIE"],
  ["ZZGLUE", "ZZ Gluer", "GLUE"],
  ["ZZSTR", "ZZ Strapper", "STRAP"],
  ["ZZPAL", "ZZ Palletiser", "PACK"],
].map(
  ([code, description, operationCode]) =>
    ({
      code,
      description,
      operationCode,
      planningResourceCode: null,
      active: true,
    }) as unknown as Machine,
);

const morningRoutes: Record<string, string> = {
  ZZCORR: "ZZCORR ZZFLX ZZSTR",
  ZZFLX: "ZZCORR ZZFLX ZZSTR",
  ZZDIE: "ZZCORR ZZDIE ZZGLUE",
  ZZPLAT: "ZZPLAT ZZPAL",
  ZZGLUE: "ZZDIE ZZGLUE ZZSTR",
};

/** A day's run orders with `jobs` jobs on each machine, for a short or a long sheet. */
const morningOrders = (jobs: number): MorningPrint["orders"] =>
  new Map(
    Object.keys(morningRoutes).map((code, m): [string, ReadonlyArray<ScheduledOperation>] => [
      code,
      Array.from({ length: jobs + (m % 2) }, (_, i) => ({
        woNo: 81500 + m * 20 + i,
        partNo: `ZZ${String(3000 + seq(m * 20 + i, 6000)).padStart(4, "0")}`,
        jobDueOn: isoPlus("2026-12-28", (m + i) % 6),
        route: morningRoutes[code] ?? "",
        plannedQty: (1 + seq(m * 20 + i, 20)) * 500,
      })) as unknown as ReadonlyArray<ScheduledOperation>,
    ]),
  );

const sheetLine = (
  id: string,
  machine: string,
  extra: { readonly order?: string; readonly note?: string; readonly jobs?: unknown[] } = {},
) => ({
  id,
  machine,
  order: extra.order ?? null,
  note: extra.note ?? "",
  ...(extra.jobs ? { jobs: extra.jobs } : {}),
});

const morningSheet = {
  people: [
    {
      id: "p1",
      operator: "ZZ Alex",
      lines: [sheetLine("l1", "ZZCORR", { note: "Check splicer before start" })],
    },
    {
      id: "p2",
      operator: "ZZ Blake",
      lines: [
        sheetLine("l2", "ZZFLX"),
        sheetLine("l3", "ZZSTR", { order: "Strap anything off FLX\nThen sweep" }),
      ],
    },
    {
      id: "p3",
      operator: "ZZ Casey",
      lines: [sheetLine("l4", "ZZDIE", { note: "New die ZZD-114" })],
    },
    { id: "p4", operator: "ZZ Devon", lines: [sheetLine("l5", "ZZPLAT")] },
    {
      id: "p5",
      operator: "ZZ Emery",
      lines: [
        sheetLine("l6", "ZZGLUE", {
          jobs: [
            {
              id: "j1",
              woNo: 81620,
              partNo: "ZZ7781",
              dueOn: "2027-01-04",
              route: "ZZDIE ZZGLUE",
              quantity: 1200,
            },
          ],
        }),
      ],
    },
    {
      id: "p6",
      operator: "ZZ Frankie",
      lines: [sheetLine("l7", "ZZPAL", { note: "Loads for ZZ Berry at 2pm" })],
    },
    { id: "p7", operator: "Temp 1", temp: true, lines: [sheetLine("l8", "ZZSTR")] },
    {
      id: "p8",
      operator: "Temp 2",
      temp: true,
      lines: [sheetLine("l9", "", { note: "Help on FLX" })],
    },
  ],
  temp: [],
  track: [
    { id: "t1", text: "Job 81501 · ZZ Acme · ships tomorrow" },
    { id: "t2", text: "ZZ Berry pads — board in at 10" },
  ],
  reminders: [{ id: "r1", text: "Fire extinguisher check" }],
} as unknown as MorningPrint["sheet"];

export type ReportFixture =
  | { readonly name: string; readonly kind: "report"; readonly print: ReportPrint }
  | { readonly name: string; readonly kind: "jobs"; readonly print: MachineJobsPrint }
  | { readonly name: string; readonly kind: "work-to"; readonly print: WorkToPrint }
  | { readonly name: string; readonly kind: "stocktake"; readonly print: StocktakePrint }
  | { readonly name: string; readonly kind: "balance"; readonly print: BalanceListPrint }
  | { readonly name: string; readonly kind: "morning"; readonly print: MorningPrint };

export const reportFixtures = (): ReadonlyArray<ReportFixture> => [
  {
    name: "outstanding-orders",
    kind: "report",
    print: {
      title: "Outstanding orders",
      description:
        "Open order lines with quantity still to ship, with free finished stock of each part.",
      parameters: [
        ["Due", "Any"],
        ["Customers", "All"],
        ["Sorted by", "Due date"],
      ],
      tables: [
        printTable({ columns: outstandingAll, rows: outstandingLines, rowKey: outstandingKey }),
      ],
    },
  },
  {
    name: "outstanding-orders-by-customer",
    kind: "report",
    print: {
      title: "Outstanding orders by customer",
      description: "Each customer's open order lines, totalled per customer.",
      parameters: [
        ["Due", "12/01/26 to 01/15/27"],
        ["Customers", "All"],
      ],
      tables: [
        printTable({
          columns: byCustomerColumns,
          rows: outstandingLines,
          rowKey: outstandingKey,
          groupBy: byCustomer,
        }),
      ],
    },
  },
  {
    name: "wide-report",
    kind: "report",
    print: {
      title: "ZZ wide report",
      parameters: [["", "Fourteen weeks"]],
      tables: [
        printTable({
          label: "Summary",
          columns: wideColumns,
          rows: wideRows.slice(0, 4),
          rowKey: (r) => String(r.id),
        }),
        printTable({
          label: "Every row",
          columns: wideColumns,
          rows: wideRows,
          rowKey: (r) => String(r.id),
        }),
      ],
    },
  },
  {
    name: "empty-report",
    kind: "report",
    print: {
      title: "ZZ empty report",
      parameters: [["Dates", "12/01/26 to 12/31/26"]],
      tables: [
        printTable({
          columns: outstandingAll,
          rows: [],
          rowKey: outstandingKey,
          empty: "Nothing was booked on these dates.",
        }),
      ],
    },
  },
  {
    name: "outstanding-jobs",
    kind: "jobs",
    print: {
      machine: "ZZFLX",
      description: "ZZ Flexo folder-gluer",
      through: "2026-12-31",
      today: "2026-12-29",
      rows: machineJobs,
    },
  },
  { name: "work-to", kind: "work-to", print: { day: "2026-12-30", lists: workToLists } },
  {
    name: "stocktake-count-sheets",
    kind: "stocktake",
    print: {
      stocktake,
      description: STOCKTAKE_DESCRIPTION,
      status: "Counting",
      lines: stocktake.lines,
      showing: [],
      showCosts: true,
    },
  },
  {
    name: "balance-list",
    kind: "balance",
    print: {
      customerCode: "ZZACME",
      customerName: "ZZ Acme Produce Co-op",
      dueBy: "2027-01-15",
      printedOn: "12/29/26",
      lines: balanceLines,
    },
  },
  {
    name: "morning-sheet",
    kind: "morning",
    print: {
      day: "2026-12-30",
      sheet: morningSheet,
      machines: morningMachines,
      orders: morningOrders(3),
    },
  },
  {
    name: "morning-sheet-long",
    kind: "morning",
    print: {
      day: "2026-12-30",
      sheet: morningSheet,
      machines: morningMachines,
      orders: morningOrders(9),
    },
  },
];
