import { type IsoDate, laterDate, partitionEntryDesign, partitionPiecesFor } from "@rl-one/domain";
import { defaultBoxesRates, partitionSetsOnSheet } from "@rl-one/domain/quoting";
import * as Arr from "effect/Array";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { addDays, daysBetween, isoWeekday } from "../production/Calendar.ts";
import { groupBy } from "../shared/groupBy.ts";
import { rowsOf } from "../shared/rows.ts";
import {
  addWorkingDays,
  at,
  COLOURS,
  customers,
  earlierDay,
  FIRST_NAMES,
  flutes,
  freightZones,
  HAULIERS,
  JOB_TITLES,
  LAST_NAMES,
  machineCrews,
  machines,
  makeRandom,
  marketSeason,
  materials,
  OPERATORS,
  place,
  type Random,
  referenceCodes,
  repEmail,
  repName,
  SEASON,
  type SeedCustomer,
  type SeedProduct,
  sixteenths,
  stockBoards,
  styles,
  sundries,
  suppliers,
  weekdayOnOrAfter,
  weekdayOnOrBefore,
} from "./catalogue.ts";
import { seedLateFeatures, seedOrderFeatures } from "./features.ts";
import { loadQuotingSeed } from "./quoting.ts";
import { adviceNo, customerPo, makeTools, round2 } from "./tools.ts";

const readIds = rowsOf({ id: Schema.Int });
const readCodes = rowsOf({ code: Schema.String });
const readPallets = rowsOf({ id: Schema.Int, quantity: Schema.Number });
const readInvoices = rowsOf({ invoiceNo: Schema.Int, invoiceDate: Schema.String });

/** Target number of sales orders over the 12 months. */
const ORDER_COUNT = 250;
/**
 * How many sales orders load at once. Staging's seed runs far from its database, so its time
 * is round trips; seed.ts sizes the connection pool above this.
 */
export const ORDER_CONCURRENCY = 12;
const sideBySide = { concurrency: ORDER_CONCURRENCY, discard: true } as const;
/** Each sales order's own random numbers, so they do not depend on what loads alongside it. */
const orderRandom = (index: number) => makeRandom(20_261_211 + Math.imul(index + 1, 0x9e3779b1));
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "");
const roundUp = (n: number, step: number) => Math.ceil(n / step) * step;
const sum = (numbers: ReadonlyArray<number>) => numbers.reduce((total, n) => total + n, 0);

/** `total` on pallets of `size`, the last with what is left. */
const pallets = (total: number, size: number) =>
  Array.from({ length: Math.ceil(total / size) }, (_, i) => ({
    quantity: Math.min(size, total - i * size),
  }));

/** Inch parts → sixteenths, rounded on the running total so they add up to the rounded sum. */
const partsIn16ths = (parts: ReadonlyArray<number>) => {
  let run = 0;
  return parts.map((part) => {
    const from = sixteenths(run);
    run += part;
    return sixteenths(run) - from;
  });
};

/**
 * A slotted box (RSC) laid out as the quoting engine lays it out: inside sizes plus the flute's
 * allowances, flap | depth | flap across the blank width, and glue tab | W | L | W | L along its
 * length with the closing panel a board's caliper short. Blank sizes in inches.
 */
const slottedLayout = (
  flute: { readonly code: string; readonly glueFlap16ths: number },
  [l, w, d]: readonly [number, number, number],
) => {
  const { allow } = defaultBoxesRates();
  const a = allow[flute.code] ?? allow.C!;
  const [L, W, D] = [l + a.l, w + a.w, d + a.d];
  const millScores16ths = partsIn16ths([W / 2, D, W / 2]);
  const crossScores16ths = partsIn16ths([flute.glueFlap16ths / 16, W, L, W, L - a.cal]);
  return {
    blankWidth: sum(millScores16ths) / 16,
    blankLength: sum(crossScores16ths) / 16,
    scores: { millScores16ths, crossScores16ths },
  };
};

const CONTACT_NOTES = [
  "Called about next quarter's volumes.",
  "Visited the plant; walked their packing line.",
  "Emailed samples feedback request.",
  "Reviewed open quotes on a call.",
];

/** A part kept in stock: a stock board size or a consumable. */
interface StockItem {
  readonly type: "board" | "sundry";
  readonly partId: number;
  readonly supplierCode: string;
  readonly price: number;
  reorderQty: number;
  reorderLevel: number;
  minStock: number;
  /** What is on its way. `po` is filled in once the PO is raised. */
  pending: {
    readonly po: { poNo: number; lineId: number };
    readonly orderedOn: IsoDate;
    readonly quantity: number;
    readonly receiveOn: IsoDate;
  } | null;
}

/** Sheets that came in together. Its pallet is known once it has been received. */
interface BoardLot {
  quantity: number;
  palletId: number;
}
interface StockBoard extends StockItem {
  readonly size: (typeof stockBoards)[number];
  readonly lots: Array<BoardLot>;
  /** The year's POs and receipts, in order. */
  readonly steps: Array<Effect.Effect<unknown>>;
}
type BoardIssue = { readonly lot: BoardLot; readonly quantity: number };

export interface SpecInfo {
  readonly specNo: string;
  readonly customer: SeedCustomer;
  readonly product: SeedProduct;
  readonly breaks: ReadonlyArray<number>;
  readonly palletQty: number;
  /** When cut from stock board, and the blanks a sheet gives. */
  readonly stock: { readonly board: StockBoard; readonly numberOut: number } | null;
  /** Mill board, bought for the job. */
  readonly mill: {
    readonly sheet: {
      readonly materialId: number;
      readonly deckle16ths: number;
      readonly chop16ths: number;
    };
    readonly grade: string;
    readonly supplierCode: string;
    readonly pricePerMsf: number;
  };
  /** "" when it is not die cut. */
  readonly dieRef: string;
  readonly colours: number;
}

/** `open` is not started; `in_progress` and `complete` have not shipped. */
type OrderStage = "cancelled" | "shipped" | "open" | "in_progress" | "complete";

interface PlannedOrder {
  readonly customer: SeedCustomer;
  readonly orderDate: IsoDate;
  readonly dueOn: IsoDate;
  readonly customerPo: string;
  readonly stage: OrderStage;
  readonly shipDate: IsoDate;
  /** Shipped in two loads: the first takes `fraction`, the rest goes on `secondDate`. */
  readonly split: { readonly fraction: number; readonly secondDate: IsoDate } | null;
  readonly rng: Random;
  readonly lines: ReadonlyArray<{
    readonly spec: SpecInfo;
    readonly quantity: number;
    /** The first order of an item carries its tooling charges. */
    readonly firstOrder: boolean;
    /** Board bought for the job, of an open order. */
    readonly millBoard: boolean;
    /** The days its job runs between. */
    readonly from: IsoDate;
    readonly to: IsoDate;
    /** The stock board its job takes, worked out before any order loads. */
    readonly issues: Array<BoardIssue>;
  }>;
}

const started = ({ stage }: PlannedOrder) => stage !== "cancelled" && stage !== "open";

/** The day a job run between `from` and `to` starts (and takes its board). */
const jobStart = (from: IsoDate, to: IsoDate) =>
  earlierDay(weekdayOnOrAfter(from), weekdayOnOrBefore(laterDate(from, to)));

/** The sheets of stock board a job of `quantity` takes, with some waste. */
const stockSheets = (quantity: number, stock: NonNullable<SpecInfo["stock"]>) =>
  Math.ceil((quantity / stock.numberOut) * 1.04);

/** What of an order comes in: all of it, or now and then 70% and the rest a few days later. */
const arrival = (pending: NonNullable<StockItem["pending"]>, rng: Random) => {
  const partial = pending.quantity >= 1000 && rng.chance(0.12);
  const quantity = partial ? roundUp(pending.quantity * 0.7, 50) : pending.quantity;
  return {
    quantity,
    adviceNo: adviceNo(rng),
    rest: partial
      ? {
          ...pending,
          quantity: pending.quantity - quantity,
          receiveOn: addWorkingDays(pending.receiveOn, rng.int(2, 4)),
        }
      : null,
  };
};

/**
 * Loads a year of made-up trading through the server's own RPC handlers (the same code the
 * website calls), signed in as the seed user, then back-dates the timestamps a service
 * stamps with `now()`.
 */
export const loadSeed = Effect.gen(function* () {
  const tools = yield* makeTools;
  const { sql, client, today, yesterday, dated, stamped, byPallet, byReference } = tools;
  const random = makeRandom(20_261_211);
  const start = addDays(today, -364);
  /** `at`, but never later than now. */
  const ts = (day: string, hour: number) => new Date(Math.min(Number(at(day, hour)), Date.now()));

  const freePallets = (partId: number) =>
    sql`
      SELECT id, quantity::float8 AS quantity FROM pallets
      WHERE part_id = ${partId} AND works_order_no IS NULL AND quantity > 0
      ORDER BY id
    `.pipe(readPallets);

  const personName = () => ({
    forename: random.pick(FIRST_NAMES),
    surname: random.pick(LAST_NAMES),
  });

  // ---- master data -----------------------------------------------------------------------

  yield* Effect.log("Reference codes, flutes, machines, styles and board grades");
  yield* Effect.forEach(referenceCodes, (code) => client.upsertReferenceCode(code), sideBySide);
  for (const zone of freightZones) yield* client.saveFreightZone(zone);
  for (const flute of flutes) yield* client.upsertFlute(flute);

  // A database that already has the machines gets their current settings.
  const existing = yield* sql`SELECT code FROM machines`.pipe(readCodes);
  for (const machine of machines) {
    if (existing.some((row) => row.code === machine.code)) yield* client.updateMachine(machine);
    else yield* client.createMachine(machine);
  }

  const styleIds = new Map<string, number>();
  for (const [key, style] of Object.entries(styles)) {
    const { styleNo, fluteCode, description, minJobValue } = style;
    const [found] = yield* sql`
      SELECT id FROM styles WHERE style_no = ${styleNo} AND flute_code = ${fluteCode}
    `.pipe(readIds);
    const { id } =
      found ??
      (yield* client.createStyle({
        styleNo,
        fluteCode,
        description,
        flapRequired: style.flapRequired ?? false,
        twoDimensional: style.twoDimensional ?? false,
        minJobValue,
        route: style.route.map((machineCode, i) => ({ seq: 20 + i * 10, machineCode })),
      }));
    styleIds.set(key, id);
  }

  const materialIds = new Map<string, number>();
  for (const { grade, fluteCode, description, lbsPerMsf } of materials) {
    const [found] = yield* sql`SELECT id FROM materials WHERE grade = ${grade}`.pipe(readIds);
    const { id } =
      found ?? (yield* client.createMaterial({ grade, fluteCode, description, lbsPerMsf }));
    materialIds.set(grade, id);
  }

  // ---- suppliers -------------------------------------------------------------------------

  yield* Effect.log(`${suppliers.length} suppliers`);
  const boardSuppliers = new Set(materials.flatMap((m) => m.suppliers));
  for (const [index, supplier] of suppliers.entries()) {
    const { code, name, postcode, phone, notes, contact } = supplier;
    const isOutworker = supplier.isOutworker ?? false;
    const domain = `${slug(name)}.example`;
    const board = boardSuppliers.has(code);
    yield* client.createSupplier({
      code,
      name,
      addressLines: [`${random.int(10, 990)} Industrial Parkway`],
      ...place(supplier.city),
      postcode,
      phone,
      email: `sales@${domain}`,
      poEmail: `orders@${domain}`,
      taxCode: "HST13",
      isOutworker,
      buyerCode: board ? "BRDBUY" : "GENBUY",
      paymentTerms: board ? "Net 30" : "Net 45",
      defaultNominal: board ? "5000" : isOutworker ? "5200" : "5300",
      notes,
    });
    const addContact = (
      person: { forename: string; surname: string; jobTitle: string; isMain?: boolean },
      mailbox: string,
    ) =>
      client.createSupplierContact({
        supplierCode: code,
        ...person,
        phone,
        email: `${mailbox}@${domain}`,
        contactCode: (person.forename.slice(0, 1) + person.surname.slice(0, 3)).toUpperCase(),
      });
    yield* addContact({ ...contact, isMain: true }, contact.forename.toLowerCase());
    if (index % 2 === 0) {
      yield* addContact({ ...personName(), jobTitle: "Accounts receivable" }, "accounts");
    }
    yield* dated(
      "suppliers",
      {
        created_at: at(addDays(start, -random.int(200, 2500)), 10),
        updated_at: at(addDays(start, -random.int(1, 150)), 10),
      },
      ["code", code],
    );
  }

  /** By grade and supplier. */
  const supplierMaterials = new Map<string, { id: number; price: number }>();
  for (const { grade, pricePerMsf, suppliers } of materials) {
    for (const [i, supplierCode] of suppliers.entries()) {
      const price = round2(pricePerMsf * (1 + i * 0.03));
      const { id } = yield* client.upsertSupplierMaterial({
        materialId: materialIds.get(grade)!,
        supplierCode,
        supplierRef: `${supplierCode.slice(2, 6)}-${grade.replace(/[^A-Z0-9]/g, "")}`,
        transportCost: 14,
        bands: [
          { fromFt2: 0, toFt2: 4999, pricePerMsf: price },
          { fromFt2: 5000, toFt2: 24999, pricePerMsf: round2(price * 0.96) },
          { fromFt2: 25000, toFt2: 9_999_999, pricePerMsf: round2(price * 0.92) },
        ],
      });
      supplierMaterials.set(`${grade}|${supplierCode}`, { id, price });
    }
  }

  // ---- stock parts -----------------------------------------------------------------------

  const boards: Array<StockBoard> = [];
  for (const size of stockBoards) {
    const { grade, deckle, chop } = size;
    const { pricePerMsf, suppliers } = materials.find((m) => m.grade === grade)!;
    const part = yield* client.createPart({
      kind: "board",
      materialId: materialIds.get(grade)!,
      deckle16ths: sixteenths(deckle),
      chop16ths: sixteenths(chop),
      description: `${grade} stock sheet ${deckle} x ${chop}`,
      isStockBoard: true,
      sheetCost: round2((((deckle * chop) / 144) * pricePerMsf) / 1000),
    });
    boards.push({
      type: "board",
      partId: part.id,
      supplierCode: suppliers[0]!,
      price: pricePerMsf,
      // Its levels follow the year's planned usage, below.
      reorderQty: 0,
      reorderLevel: 0,
      minStock: 0,
      pending: null,
      size,
      lots: [],
      steps: [],
    });
  }

  const sundryItems: Array<StockItem & { readonly monthlyUse: number }> = [];
  for (const { partNo, description, monthlyUse, price, supplier, minStock } of sundries) {
    const reorderLevel = Math.round(minStock * 1.4);
    const part = yield* client.createPart({
      kind: "other",
      partNo,
      description,
      unitCode: "EAC",
      sheetCost: price,
      minStock,
      reorderLevel,
    });
    sundryItems.push({
      type: "sundry",
      partId: part.id,
      supplierCode: supplier,
      price,
      reorderQty: monthlyUse * 6,
      reorderLevel,
      minStock,
      pending: null,
      monthlyUse,
    });
  }

  // ---- customers -------------------------------------------------------------------------

  yield* Effect.log(`${customers.length} customers and prospects`);
  const firstContact = new Map<string, number>();
  const secondAddress = new Map<string, number>();
  for (const [index, customer] of customers.entries()) {
    const { city, volume, startDay, endDay, since, prospect, products, ...fields } = customer;
    const { secondAddress: otherAddress, ...account } = fields;
    const { code: customerCode, phone } = account;
    const domain = `${slug(customer.name)}.example`;
    const lastContact = weekdayOnOrBefore(addDays(today, -random.int(2, 40)));
    yield* client.createCustomer({
      ...account,
      accountType: prospect ? "prospect" : "customer",
      addressLines: [
        `${random.int(10, 4800)} ${random.pick(["Concession", "Line", "Side", "County"])} Road ${random.int(2, 30)}`,
      ],
      ...place(city),
      email: `purchasing@${domain}`,
      enquirySourceCode: random.pick(["WEB", "REFERRAL", "TRADESHOW", "COLD"]),
      paymentTerms: prospect ? "" : random.pick(["Net 30", "Net 30", "Net 45", "2% 10, net 30"]),
      emailInvoices: random.chance(0.6),
      deliveryInstructions: random.pick([
        "",
        "",
        "Dock hours 7:00-15:00",
        "Call 30 minutes before arrival",
      ]),
    });
    const createdOn = prospect
      ? addDays(today, -random.int(20, 120))
      : startDay !== undefined
        ? addDays(start, startDay - random.int(20, 45))
        : addDays(start, -random.int(60, 2400));
    yield* dated("customers", { created_at: at(createdOn, 11) }, ["code", customerCode]);
    // Made-up quote letters (ZZA, ZZB, ...), so seeded quotes read ZZA0001 and never take
    // letters a real customer might want. Letters a test customer already took are skipped:
    // that customer's first quote picks from its name instead.
    yield* client
      .updateCustomer({
        code: customerCode,
        itemPrefix: `ZZ${String.fromCharCode(65 + (index % 26))}`,
      })
      .pipe(Effect.catchTag("ItemPrefixTaken", () => Effect.void));
    for (let i = 0; i < (random.chance(0.5) ? 2 : 1); i++) {
      const { forename, surname } = personName();
      const contact = yield* client.createContact({
        customerCode,
        surname,
        forename,
        jobTitle: random.pick(i === 0 ? JOB_TITLES.slice(0, 2) : JOB_TITLES),
        phone,
        email: `${forename.toLowerCase()}.${surname.toLowerCase()}@${domain}`,
      });
      if (i === 0) firstContact.set(customerCode, contact.id);
    }
    yield* client.logCustomerActivity({
      customerCode,
      occurredOn: lastContact,
      contactId: firstContact.get(customerCode)!,
      outcomeCode: prospect ? "QUOTED" : random.pick(["FOLLOWUP", "QUOTED"]),
      notes: `${repName(account.repCode)}: ${random.pick(CONTACT_NOTES)}`,
    });
    if (otherAddress) {
      const address = yield* client.createDeliveryAddress({
        customerCode,
        name: otherAddress,
        addressLines: [`${random.int(10, 990)} Distribution Way`],
        ...place(city),
        postcode: account.postcode,
        deliveryCode: account.deliveryCode,
        zoneCode: account.zoneCode,
      });
      secondAddress.set(customerCode, address.id);
    }
  }
  const codes = sql.in(customers.map((c) => c.code));
  yield* sql`
    UPDATE contacts c SET created_at = cu.created_at FROM customers cu
    WHERE cu.code = c.customer_code AND cu.code IN ${codes}
  `;

  // ---- specs -----------------------------------------------------------------------------

  yield* Effect.log("Items with quantity breaks");
  // Each spec's details are worked out first, in catalogue order, so they are the same every
  // run; then the specs load alongside each other (only their numbers depend on that order).
  const specPlans = customers.flatMap((customer) =>
    customer.products.map((product, index) => {
      const style = styles[product.style];
      const flute = flutes.find((f) => f.code === style.fluteCode)!;
      const material = random.pick(materials.filter((m) => m.fluteCode === flute.code));
      const supplierCode = random.pick(material.suppliers);
      const supplierMaterial = supplierMaterials.get(`${material.grade}|${supplierCode}`)!;
      const [l, w, d] = product.size;
      // Slotted boxes are laid out as the quoting engine lays them out (glue tab on a width
      // panel); other styles keep their catalogue blank.
      const slotted = style.slotted ? slottedLayout(flute, product.size) : null;
      const [blankLength, blankWidth] = slotted
        ? [slotted.blankLength, slotted.blankWidth]
        : style.blank(l, w, d);
      // A partition is cut from sheets that each give whole partitions.
      const pieces = product.cells && partitionPiecesFor(...product.cells);
      const [longN, shortN] = [pieces?.long.perPartition ?? 0, pieces?.short.perPartition ?? 0];
      const partitionsOn = (sheetWidth: number, sheetLength: number) =>
        partitionSetsOnSheet(
          { h: d, longL: l, longN, shortL: w, shortN },
          sheetWidth,
          sheetLength,
          0,
        ).sets;
      const fits = boards.find(
        ({ size: { grade, deckle, chop } }) =>
          grade === material.grade &&
          (pieces ? partitionsOn(deckle, chop) > 0 : blankWidth <= deckle && blankLength <= chop),
      );
      const board = fits && random.chance(0.7) ? fits : null;
      const [sheetWidth, sheetLength] = board
        ? [board.size.deckle, board.size.chop]
        : pieces
          ? // Ordered to size, one partition's pieces lie one above another on their sheet.
            [d * (longN + shortN), l]
          : [blankWidth, blankLength];
      const partition =
        pieces &&
        partitionEntryDesign({
          cellsAlong: product.cells![0],
          cellsAcross: product.cells![1],
          length16ths: sixteenths(l),
          width16ths: sixteenths(w),
          height16ths: sixteenths(d),
          ...pieces,
          method: "slotted",
          sheetWidth16ths: sixteenths(sheetWidth),
          sheetLength16ths: sixteenths(sheetLength),
          partitionsPerSheet: partitionsOn(sheetWidth, sheetLength),
          stock: board !== null,
        });
      const numberOutDeckle = partition?.numberOutDeckle ?? Math.floor(sheetWidth / blankWidth);
      const numberOutChop = partition?.numberOutChop ?? Math.floor(sheetLength / blankLength);
      const numberOut = numberOutDeckle * numberOutChop;
      const blankArea = (blankLength * blankWidth) / 144;
      const boardEach = board
        ? (((sheetWidth * sheetLength) / 144) * material.pricePerMsf) / 1000 / numberOut
        : (blankArea * supplierMaterial.price) / 1000;
      const printed = style.maxColours > 0 && random.chance(style.printChance);
      const colours = printed ? random.int(1, style.maxColours) : 0;
      const convertEach =
        0.05 + 0.035 * style.route.length + colours * 0.015 + (style.dieCut ? 0.04 : 0);
      const breaks =
        blankArea < 2.5
          ? [2500, 5000, 10000]
          : blankArea < 5
            ? [1000, 2500, 5000]
            : [500, 1000, 2000];
      const markupPct =
        { A: 24, B: 30, C: 36 }[customer.classificationCode] + Math.round(random.between(-3, 3));
      const palletQty = Math.max(
        50,
        roundUp(2400 / blankArea / Math.max(1, flute.thickness16ths / 2), 25),
      );
      const short = customer.code.slice(2, 6);
      const dieRef = style.dieCut ? `D-${short}${index + 1}` : "";
      const contactId = firstContact.get(customer.code);
      const deliveryAddressId = secondAddress.get(customer.code);
      const input: Parameters<typeof client.createSpec>[0] = {
        customerCode: customer.code,
        customerRef: `${short}-${100 + index * 7}`,
        description: product.name,
        styleId: styleIds.get(product.style)!,
        length16ths: sixteenths(l),
        width16ths: sixteenths(w),
        depth16ths: sixteenths(d),
        joint: style.twoDimensional ? "none" : "internal",
        closure: style.closure,
        glueFlap16ths: style.flapRequired ? flute.glueFlap16ths : 0,
        numberOutDeckle,
        numberOutChop,
        dieCut: style.dieCut,
        dieRef,
        ...(board
          ? { stockBoardPartId: board.partId }
          : { supplierMaterialId: supplierMaterial.id }),
        blankWidth16ths: sixteenths(blankWidth),
        blankLength16ths: sixteenths(blankLength),
        ...slotted?.scores,
        ...partition,
        printed,
        ...(printed && {
          printMethod: "flexo",
          printRef: `ART-${short}-${index + 1}`,
          colours: COLOURS.slice(0, colours),
        }),
        palletTypeCode: "STD",
        palletQty,
        bundled: true,
        bundleQty: style.twoDimensional ? 50 : 25,
        jobNotes: random.pick([
          "Band in 25s, max pallet height 60in.",
          "Corner boards on every pallet.",
          "Label each pallet with the customer PO.",
          "",
        ]),
        specialRequirements: random.chance(0.3) ? "Print must face out on the pallet" : "",
        ...(contactId !== undefined && { contactId }),
        ...(deliveryAddressId !== undefined && random.chance(0.4) && { deliveryAddressId }),
      };
      const firstUse = Math.max(product.introDay ?? 0, customer.startDay ?? 0);
      const createdOn =
        product.quote !== undefined
          ? addDays(today, -random.int(3, 50))
          : firstUse > 0
            ? addDays(start, firstUse - random.int(10, 30))
            : addDays(start, -random.int(20, 700));
      const info: Omit<SpecInfo, "specNo"> = {
        customer,
        product,
        breaks,
        palletQty,
        stock: board && { board, numberOut },
        mill: {
          sheet: {
            materialId: materialIds.get(material.grade)!,
            deckle16ths: sixteenths(sheetWidth),
            chop16ths: sixteenths(sheetLength),
          },
          grade: material.grade,
          supplierCode,
          pricePerMsf: supplierMaterial.price,
        },
        dieRef,
        colours,
      };
      const qtyBreaks = breaks.map((quantity, i) => ({
        quantity,
        totalCostPer1000: round2((boardEach + convertEach) * 1000 * [1.12, 1, 0.93][i]!),
        markupPct,
      }));
      return { input, qtyBreaks, createdOn, info };
    }),
  );
  const specs: ReadonlyArray<SpecInfo> = yield* Effect.forEach(
    specPlans,
    Effect.fn("seed.createSpec")(function* ({ input, qtyBreaks, createdOn, info }) {
      const { specNo } = yield* client.createSpec(input);
      yield* client.setSpecQtyBreaks({ specNo, breaks: qtyBreaks });
      const quote = info.product.quote;
      if (quote !== "pending") {
        yield* client.setSpecStatus({
          specNo,
          status: quote ?? "approved",
          ...(quote === "dead" && { lostReasonCode: "PRICE" }),
        });
      }
      const created = at(createdOn, 14);
      yield* dated("specs", { created_at: created }, ["item_no", specNo]);
      yield* sql`
        UPDATE spec_versions SET created_at = ${created}, updated_at = ${at(createdOn, 15)}
        WHERE spec_id = (SELECT id FROM specs WHERE item_no = ${specNo})
      `;
      return { ...info, specNo };
    }),
    { concurrency: ORDER_CONCURRENCY },
  );

  // Samples for some quotes, CRM tasks for prospects and accounts.
  for (const spec of specs.filter((s) => s.product.quote === "pending").slice(0, 4)) {
    const requestedOn = weekdayOnOrBefore(addDays(today, -random.int(5, 20)));
    const { id } = yield* client.createSpecSample({
      specNo: spec.specNo,
      requestedBy: repName(spec.customer.repCode),
      requestedOn,
      dueOn: addWorkingDays(requestedOn, 5),
      quantity: random.pick([5, 10, 25]),
      notes: "Plain samples for fit test",
    });
    if (random.chance(0.5)) {
      yield* client.sendSpecSample({
        id,
        sentOn: addWorkingDays(requestedOn, 4),
        sentVia: "Courier",
      });
      yield* client.replySpecSample({
        id,
        status: "approved",
        repliedBy: "Customer",
        repliedOn: addWorkingDays(requestedOn, 6),
        replyNotes: "Fit is good, please quote print",
      });
    }
  }
  // The tooling register: a die or plate set for every die and print reference the specs
  // name, spread over the shelves, a few worn or damaged.
  const versions = sql`
    FROM specs s JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
    WHERE s.customer_code IN ${codes}`;
  const toolRefs = yield* sql<{ kind: "die" | "plate"; number: string; colours: Array<string> }>`
    SELECT DISTINCT 'die' AS kind, v.die_ref AS number, '{}'::text[] AS colours
    ${versions} AND v.die_ref <> ''
    UNION ALL
    SELECT DISTINCT 'plate', v.print_ref, v.colours ${versions} AND v.print_ref <> ''
    ORDER BY 1, 2
  `;
  yield* Effect.forEach(
    toolRefs.entries(),
    ([i, { kind, number, colours }]) =>
      client.createTooling({
        kind,
        number,
        ...(kind === "die"
          ? {
              description: "Steel rule cutting die",
              dieType: i % 4 === 0 ? "rotary" : "flatbed",
              numberUp: 1 + (i % 3),
              location: `Shelf ${1 + (i % 24)} ${"ABCD"[i % 4]}`,
              maker: "ZZ Die Works",
            }
          : {
              description: "Flexo plate set",
              colours,
              location: `Plate rack ${1 + (i % 6)}`,
              maker: "ZZ Plate Co",
            }),
        ...(i % 11 === 5
          ? { condition: "damaged", conditionNote: "Rule lifting on one corner" }
          : { condition: i % 5 === 2 ? "worn" : "good" }),
      }),
    sideBySide,
  );

  const taskNotes = {
    CALL: "Check in on upcoming volumes",
    VISIT: "Plant visit: review packaging line",
    QUOTE: "Chase the outstanding quote",
    SAMPLE: "Ask for feedback on the samples",
  };
  for (const [i, { code, prospect, repCode }] of customers.entries()) {
    if (!prospect && i % 3 !== 0) continue;
    const type = prospect ? random.pick(["QUOTE", "SAMPLE", "VISIT"] as const) : "CALL";
    const { id } = yield* client.createCrmTask({
      customerCode: code,
      taskTypeCode: type,
      assignedTo: repEmail(repCode),
      dueOn: weekdayOnOrAfter(addDays(today, random.int(-6, 18))),
      notes: taskNotes[type],
      ratingPct: prospect ? random.pick([25, 50, 75]) : null,
    });
    const createdOn = addDays(today, -random.int(7, 40));
    yield* dated("crm_tasks", { created_at: at(createdOn, 10) }, ["id", id]);
    if (!prospect && random.chance(0.4)) {
      yield* client.completeCrmTask({ id, completionNote: "Spoke with purchasing" });
      const completedOn = addDays(today, -random.int(1, 6));
      yield* dated("crm_tasks", { completed_at: at(completedOn, 15) }, ["id", id]);
    }
  }

  // ---- a customer price increase, ten weeks ago --------------------------------------

  // Applied before the year's orders go in, so orders from its effective date on are priced
  // with it (and remember the price before it, for a roll-back).
  const increaseOn = weekdayOnOrBefore(addDays(today, -70));
  const increased = customers.filter(
    (c, i) => c.volume > 0 && c.endDay === undefined && !c.since && i % 3 === 1,
  );
  const increase = yield* client.savePriceIncrease({
    kind: "customer",
    name: "Spring board cost increase",
    effectiveDate: increaseOn,
    defaultPct: 6,
    notes: "Mill board prices up; passed on to customers on the 6% default.",
    customers: increased.map((c, i) => ({
      customerCode: c.code,
      pct: i === 0 ? 4 : 6,
      reason: i === 0 ? "Contract caps increases at 4%" : "",
    })),
  });
  yield* client.applyPriceIncrease({ id: increase.id });
  yield* dated(
    "price_increases",
    {
      created_at: at(addDays(increaseOn, -24), 10),
      applied_at: at(addDays(increaseOn, -14), 11),
    },
    ["id", increase.id],
  );

  // ---- plan the year's orders (pure) --------------------------------------------------

  const orderable = specs.filter((s) => s.product.quote === undefined && s.customer.volume > 0);
  const days = Array.from({ length: 365 }, (_, offset) => {
    const day = addDays(start, offset);
    const month = Number(day.slice(5, 7));
    return { day, offset, month, weight: SEASON[month]! * (0.8 + 0.4 * (offset / 364)) };
  }).filter(({ day }) => weekdayOnOrAfter(day) === day);
  const totalWeight = sum(days.map((d) => d.weight));
  const plan: Array<PlannedOrder> = [];
  const ordered = new Set<SpecInfo>();
  for (const { day, weight, offset, month } of days) {
    const expected = (ORDER_COUNT * weight) / totalWeight;
    const count = Math.floor(expected) + (random.chance(expected % 1) ? 1 : 0);
    const onSale = orderable.filter((s) => (s.product.introDay ?? 0) <= offset);
    const eligible = customers.filter(
      (c) =>
        (c.startDay ?? 0) <= offset &&
        offset <= (c.endDay ?? 999) &&
        onSale.some((s) => s.customer === c),
    );
    for (let n = 0; n < count; n++) {
      const customer = random.weighted(
        eligible,
        (c) => c.volume * marketSeason(c.marketCode, month),
      );
      const available = onSale.filter((s) => s.customer === customer);
      const lineCount = Math.min(
        available.length,
        random.chance(0.72) ? 1 : random.chance(0.75) ? 2 : 3,
      );
      const chosen = new Set<SpecInfo>();
      while (chosen.size < lineCount) chosen.add(random.pick(available));
      // Mostly the middle quantity break.
      const lines = [...chosen].map((spec) => ({
        spec,
        quantity: spec.breaks[random.weighted([0, 1, 2], (i) => [0.3, 0.45, 0.25][i]!)]!,
      }));
      const dueOn = addWorkingDays(day, random.int(10, 25));
      const roll = random.next();
      const shipDate = addWorkingDays(
        dueOn,
        roll < 0.7 ? -random.int(0, 3) : roll < 0.92 ? random.int(1, 2) : random.int(3, 6),
      );
      const late = dueOn < today && dueOn >= addDays(today, -12) && random.chance(0.45);
      const gone =
        day < addDays(today, -30) && random.chance(0.02)
          ? "cancelled"
          : shipDate < today && !late
            ? "shipped"
            : null;
      const split =
        gone === "shipped" && random.chance(0.08)
          ? {
              fraction: random.between(0.5, 0.7),
              secondDate: addWorkingDays(shipDate, random.int(2, 5)),
            }
          : null;
      const elapsed = daysBetween(day, today) / Math.max(1, daysBetween(day, dueOn));
      const progress =
        dueOn < today
          ? random.chance(0.5)
            ? "complete"
            : "in_progress"
          : elapsed >= 0.7
            ? "complete"
            : elapsed >= 0.3
              ? "in_progress"
              : "open";
      const rng = orderRandom(plan.length);
      plan.push({
        customer,
        orderDate: day,
        dueOn,
        customerPo: customerPo(random),
        stage: gone ?? progress,
        shipDate,
        split,
        rng,
        lines: lines.map(({ spec, quantity }) => {
          const firstOrder = !ordered.has(spec);
          ordered.add(spec);
          const planned = { spec, quantity, firstOrder, issues: [] };
          if (gone) {
            return {
              ...planned,
              millBoard: false,
              from: addWorkingDays(day, 2),
              to: addWorkingDays(shipDate, -1),
            };
          }
          // Open orders: board bought for the job (cut from stock board otherwise), and work in
          // the last few days.
          const millBoard = !spec.stock && rng.chance(0.55);
          const lately = addWorkingDays(yesterday, -rng.int(0, 4));
          const from = earlierDay(laterDate(addWorkingDays(day, 1), lately), yesterday);
          return { ...planned, millBoard, from, to: yesterday };
        }),
      });
    }
  }
  const openCount = plan.filter((o) => o.stage !== "shipped" && o.stage !== "cancelled").length;
  yield* Effect.log(
    `Planned ${plan.length} sales orders from ${start} to ${today} (${openCount} open)`,
  );

  // Stock board levels from the year's planned usage: two or three reorders a year.
  for (const board of boards) {
    const usage = sum(
      plan
        .filter((o) => o.stage !== "cancelled")
        .flatMap((o) => o.lines)
        .map(({ quantity, spec: { stock } }) =>
          stock?.board === board ? stockSheets(quantity, stock) : 0,
        ),
    );
    board.reorderQty = Math.max(500, roundUp(usage / 2.5, 250));
    board.reorderLevel = roundUp(board.reorderQty * 0.45, 50);
    board.minStock = roundUp(board.reorderQty * 0.3, 50);
    yield* client.updatePart({
      id: board.partId,
      minStock: board.minStock,
      reorderLevel: board.reorderLevel,
    });
  }

  // ---- stock: opening balances, replenishment -------------------------------------------

  yield* Effect.log("Opening stock");
  const openingDay = weekdayOnOrBefore(addDays(start, -1));
  const open = (input: Omit<Parameters<typeof client.adjustStock>[0], "reasonText">) =>
    tools.adjustStock(at(openingDay, 16), {
      ...input,
      reasonCode: "COUNT",
      reasonText: "Opening stock count",
    });
  yield* Effect.forEach(
    boards,
    (board) => {
      const quantity = Math.max(250, roundUp(board.reorderQty * 0.9, 50));
      return open({
        partId: board.partId,
        quantityDelta: quantity,
        locationCode: "BOARD",
        palletTypeCode: "STD",
      }).pipe(Effect.map((pallet) => board.lots.push({ quantity, palletId: pallet.id })));
    },
    sideBySide,
  );
  yield* Effect.forEach(
    sundryItems,
    ({ partId, monthlyUse }) =>
      open({ partId, quantityDelta: Math.round(monthlyUse * 2.5), locationCode: "STORES" }),
    sideBySide,
  );

  const raise = ({ type, supplierCode, partId, reorderQty, price }: StockItem, day: IsoDate) =>
    client
      .createPurchaseOrder({
        type,
        supplierCode,
        orderDate: day,
        ...(type === "board" && { notes: "Stock board replenishment" }),
        lines: [
          {
            partId,
            quantity: reorderQty,
            price,
            dueOn: addWorkingDays(day, type === "board" ? 5 : 4),
          },
        ],
      })
      .pipe(Effect.map((po) => ({ poNo: po.poNo, lineId: po.lines[0]!.id })));

  /** What is on its way has come in by `day`. */
  const isIn = ({ pending }: StockItem, day: IsoDate) =>
    pending !== null && pending.receiveOn <= day && pending.receiveOn < today;

  /** Receives what has come in by `day`: consumables on two pallets, board as one total. */
  const flush = Effect.fn("seed.flush")(function* (
    items: ReadonlyArray<StockItem>,
    day: IsoDate,
    rng: Random,
  ) {
    for (const item of items) {
      while (isIn(item, day)) {
        const { po, receiveOn } = item.pending!;
        const { quantity, adviceNo, rest } = arrival(item.pending!, rng);
        const size = Math.max(10, Math.round(item.reorderQty / 2));
        yield* tools.receive(po.poNo, receiveOn, 9.5, adviceNo, [
          {
            poLineId: po.lineId,
            quantity,
            ...(item.type === "sundry" && { pallets: pallets(quantity, size) }),
          },
        ]);
        item.pending = rest;
      }
    }
  });

  const freeStock = (partId: number) =>
    freePallets(partId).pipe(Effect.map((rows) => sum(rows.map((p) => p.quantity))));

  const reorder = Effect.fn("seed.reorder")(function* (item: StockItem, day: IsoDate, rng: Random) {
    if (item.pending || (yield* freeStock(item.partId)) > item.reorderLevel) return;
    const po = yield* raise(item, day);
    const wait = item.type === "board" ? rng.int(4, 7) : rng.int(3, 6);
    item.pending = {
      po,
      orderedOn: day,
      quantity: item.reorderQty,
      receiveOn: addWorkingDays(day, wait),
    };
  });

  const issueMaterial = (woNo: number, palletId: number, quantity: number, when: Date) =>
    stamped(when, client.issueMaterial({ woNo, palletId, quantity }), () =>
      sql.and([byPallet(palletId), byReference(`WO ${woNo} material issue`)]),
    );
  /** Issue board to a job from a pallet, dated `when`. */
  const issueBoard = Effect.fn("seed.issueBoard")(function* (
    ...[woNo, palletId, quantity, when]: Parameters<typeof issueMaterial>
  ) {
    const [issue] = yield* issueMaterial(woNo, palletId, quantity, when);
    yield* dated("material_issues", { issued_at: when }, ["id", issue!.id]);
  });

  /** Take `quantity` off free pallets, oldest first: issued to a job, or used up. */
  const consume = Effect.fn("seed.consume")(function* (
    partId: number,
    quantity: number,
    when: Date,
    woNo?: number,
  ) {
    let left = quantity;
    for (const pallet of yield* freePallets(partId)) {
      if (left <= 0) break;
      const take = Math.min(left, pallet.quantity);
      if (woNo === undefined) {
        yield* tools.adjustStock(when, {
          partId,
          palletId: pallet.id,
          quantityDelta: -take,
          reasonCode: "USED",
          reasonText: "Used in production",
        });
      } else {
        yield* issueBoard(woNo, pallet.id, take, when);
      }
      left -= take;
    }
  });

  /** Sundries used up, received and reordered, month by month until last month. */
  const monthlyConsumption = Effect.fn("seed.monthlyConsumption")(function* (rng: Random) {
    const last = addDays(today, 1).slice(0, 7);
    let month = start.slice(0, 7);
    while (month < last) {
      const day28 = `${month}-28` as IsoDate;
      const monthEnd = weekdayOnOrBefore(day28);
      const factor = SEASON[Number(month.slice(5, 7))]!;
      for (const item of sundryItems) {
        yield* flush(sundryItems, monthEnd, rng);
        const use = Math.round(item.monthlyUse * factor * rng.between(0.85, 1.15));
        yield* consume(item.partId, use, at(monthEnd, 16));
        yield* reorder(item, monthEnd, rng);
      }
      month = addDays(day28, 4).slice(0, 7);
    }
  });

  // ---- production --------------------------------------------------------------------

  /** Board bought for one job: a sheet part of the blank size, one per size. */
  const jobBoardParts = new Map<string, number>();
  const sheetKey = ({ mill }: SpecInfo) => Object.values(mill.sheet).join("x");
  const jobBoardPart = Effect.fn("seed.jobBoardPart")(function* (spec: SpecInfo) {
    const cached = jobBoardParts.get(sheetKey(spec));
    if (cached !== undefined) return cached;
    const part = yield* client.createPart({
      kind: "board",
      ...spec.mill.sheet,
      description: `${spec.mill.grade} sheet for ${spec.product.name}`,
    });
    jobBoardParts.set(sheetKey(spec), part.id);
    return part.id;
  });

  /**
   * Book every operation of a job between `from` and `to` (or its `firstOnly`), then complete it
   * and book it to stock. Returns the quantity booked to stock (the order quantity plus any
   * overs). A sales order loading alongside others passes its own `rng`, and the stock board
   * `issues` worked out for it in advance (see the replenishment plan below).
   */
  const runJob = Effect.fn("seed.runJob")(function* (
    woNo: number,
    spec: SpecInfo,
    quantity: number,
    from: IsoDate,
    to: IsoDate,
    options: {
      readonly firstOnly?: boolean;
      readonly rng?: Random;
      readonly issues?: ReadonlyArray<BoardIssue>;
    } = {},
  ) {
    const { firstOnly = false, rng = random, issues } = options;
    const job = yield* client.getWorksOrder({ woNo });
    const last = weekdayOnOrBefore(laterDate(from, to));
    let day = jobStart(from, to);
    const boardAt = at(day, 6.5);
    if (spec.stock && issues) {
      for (const { lot, quantity } of issues) {
        yield* issueBoard(woNo, lot.palletId, quantity, boardAt);
      }
    } else if (spec.stock) {
      const { board } = spec.stock;
      yield* flush([...boards, ...sundryItems], day, random);
      yield* consume(board.partId, stockSheets(quantity, spec.stock), boardAt, woNo);
      yield* reorder(board, day, random);
    } else if (job.needsBoard && job.boardIssuedQty <= 0) {
      // Mill board delivered for the job: on a pallet, then issued (no booking before).
      const sheets = roundUp(quantity * 1.05, 10);
      const pallet = yield* tools.adjustStock(at(day, 6), {
        partId: yield* jobBoardPart(spec),
        quantityDelta: sheets,
        reasonText: `Board for job ${woNo}`,
      });
      yield* issueMaterial(woNo, pallet.id, sheets, boardAt);
    }
    const ops = firstOnly ? job.operations.slice(0, 1) : job.operations;
    const partial = firstOnly && job.operations.length === 1;
    for (const [i, op] of ops.entries()) {
      const goodQty = partial ? Math.round(quantity * rng.between(0.4, 0.7)) : quantity;
      const jam = rng.chance(0.1);
      yield* client.bookProduction({
        operationId: op.id,
        goodQty,
        scrapQty: Math.round(goodQty * rng.between(0.005, 0.03)),
        // Hand work is booked by the crew on it, costed at the standard rate, without hours.
        ...(op.handWork
          ? { crewSize: rng.int(2, 4) }
          : {
              setupHours: round2((op.setupMinutes / 60) * rng.between(0.8, 1.3)),
              runHours: round2((goodQty / Math.max(1, op.runSpeed)) * rng.between(0.95, 1.3)),
              ...(jam && {
                downHours: round2(rng.between(0.25, 1.5)),
                downtimeReasonCode: "MACHINE",
              }),
            }),
        operatorCode: rng.pick(OPERATORS),
        bookedAt: ts(day, 7 + rng.between(0, 8)),
      });
      if (firstOnly && !partial) yield* client.completeOperation({ operationId: op.id });
      const next = addWorkingDays(day, 1);
      if (i < ops.length - 1 && next <= last) day = next;
    }
    if (firstOnly) return 0;
    const overs = rng.chance(0.15) ? Math.round(quantity * rng.between(0.01, 0.03)) : 0;
    const total = quantity + overs;
    const bookedAt = ts(day, 15 + rng.between(0, 1.5));
    // Usually booking the last operation completed it already; before the stock is booked,
    // completing leaves the order line open for despatch.
    yield* client.completeWorksOrder({ woNo });
    yield* stamped(
      bookedAt,
      client.bookToStock({
        woNo,
        quantity: total,
        pallets: pallets(total, Math.max(spec.palletQty, Math.ceil(total / 8))).map((pallet) => ({
          ...pallet,
          palletTypeCode: "STD",
        })),
        receivedAt: bookedAt,
      }),
      () => byReference(`WO ${woNo} %`),
    );
    return total;
  });

  /**
   * A job's machine operations on consecutive working days from `from`; one part-run carries on
   * today. Planned once every order has loaded, in plan order, so each machine's running order is
   * the same every run.
   */
  const planJob = Effect.fn("seed.planJob")(function* (woNo: number, from: IsoDate) {
    const job = yield* client.getWorksOrder({ woNo });
    let day = weekdayOnOrAfter(from);
    return job.operations
      .filter((op) => op.completedAt === null)
      .map(({ id, machineCode, bookedQty }, i) => {
        if (i === 0 && bookedQty > 0) {
          return { operationId: id, machineCode, plannedOn: weekdayOnOrAfter(today) };
        }
        const plannedOn = day;
        day = addWorkingDays(day, 1);
        return { operationId: id, machineCode, plannedOn };
      });
  });

  // ---- sales orders: decided in plan order before any loads -----------------------------

  // Sales orders load concurrently (see ORDER_CONCURRENCY), so everything they share is decided
  // first, in plan order: each order's random numbers and which order of a spec carries its
  // tooling charges (in the plan), the bought-in board parts, and the stock board each job takes
  // from which pallet (with the replenishment POs and receipts that keeps up).

  // A bought-in board part takes its name from the first spec (in plan order) that uses it.
  const boardPartSpecs = new Map<string, SpecInfo>();
  for (const order of plan) {
    for (const { spec, millBoard } of order.lines) {
      if (spec.stock || boardPartSpecs.has(sheetKey(spec))) continue;
      if (started(order) || millBoard) boardPartSpecs.set(sheetKey(spec), spec);
    }
  }
  yield* Effect.forEach(boardPartSpecs.values(), jobBoardPart, sideBySide);

  // Stock board, run through the year in memory: each job's sheets off the oldest pallets,
  // a reorder when free stock falls to the reorder level, received a few days later.
  const stockRandom = makeRandom(20_261_212);
  const yearOrder = (board: StockBoard, day: IsoDate, receiveOn: IsoDate) => {
    const po = { poNo: 0, lineId: 0 };
    board.steps.push(
      raise(board, day).pipe(
        Effect.map((raised) => Object.assign(po, raised)),
        Effect.orDie,
      ),
    );
    board.pending = { po, orderedOn: day, quantity: board.reorderQty, receiveOn };
  };
  const yearReceive = (board: StockBoard) => {
    const { po, receiveOn } = board.pending!;
    const { quantity, adviceNo, rest } = arrival(board.pending!, stockRandom);
    // Board is received by the sheet: one lot a receipt, traced by its PO.
    const lot = { quantity, palletId: 0 };
    board.lots.push(lot);
    board.steps.push(
      Effect.gen(function* () {
        const line = { poLineId: po.lineId, quantity };
        yield* tools.receive(po.poNo, receiveOn, 9.5, adviceNo, [line]);
        const [pallet] = yield* sql`
          SELECT id FROM pallets WHERE part_id = ${board.partId} ORDER BY id DESC LIMIT 1
        `.pipe(readIds);
        lot.palletId = pallet!.id;
      }).pipe(Effect.orDie),
    );
    board.pending = rest;
  };
  const yearFlush = (day: IsoDate) => {
    for (const board of boards) while (isIn(board, day)) yearReceive(board);
  };
  const onFloor = (board: StockBoard) => sum(board.lots.map((lot) => lot.quantity));
  // A job is never run short of board: with too few sheets on the floor for it, the reorder on
  // its way (or one placed now) comes in the working day before.
  const yearExpedite = (board: StockBoard, day: IsoDate, sheets: number) => {
    while (onFloor(board) < sheets) {
      if (!board.pending) yearOrder(board, day, day);
      const pending = board.pending!;
      const inTime = laterDate(pending.orderedOn, addWorkingDays(day, -1));
      board.pending = { ...pending, receiveOn: earlierDay(pending.receiveOn, inTime) };
      yearReceive(board);
    }
  };
  for (const order of plan) {
    yearFlush(order.orderDate);
    if (!started(order)) continue;
    for (const { spec, quantity, from, to, issues } of order.lines) {
      if (!spec.stock) continue;
      const { board } = spec.stock;
      const day = jobStart(from, to);
      yearFlush(day);
      let left = stockSheets(quantity, spec.stock);
      yearExpedite(board, day, left);
      for (const lot of board.lots) {
        const take = Math.min(left, lot.quantity);
        if (take <= 0) continue;
        issues.push({ lot, quantity: take });
        lot.quantity -= take;
        left -= take;
      }
      if (!board.pending && onFloor(board) <= board.reorderLevel) {
        yearOrder(board, day, addWorkingDays(day, stockRandom.int(4, 7)));
      }
    }
  }
  yearFlush(yesterday);

  // The year's stock board POs and receipts go in before the orders that use them: each board's
  // in order, the boards alongside each other.
  yield* Effect.forEach(
    boards,
    (board) => Effect.forEach(board.steps, (step) => step, { discard: true }),
    sideBySide,
  );

  // ---- sales orders ------------------------------------------------------------------

  yield* Effect.log("Sales orders, production, shipments and invoices");
  // Up to ORDER_CONCURRENCY orders load at once. Orders for the same spec despatch in plan
  // order, since a despatch can take the spec's free stock when its job's stock falls short.
  const lanes = yield* Semaphore.make(ORDER_CONCURRENCY);
  const loaded = yield* Effect.forEach(plan, () => Deferred.make<void>());
  const lastOfSpec = new Map<string, number>();
  const waitsFor = plan.map((order, i) => {
    const earlier = new Set<number>();
    for (const { spec } of order.lines) {
      const j = lastOfSpec.get(spec.specNo);
      if (j !== undefined) earlier.add(j);
      lastOfSpec.set(spec.specNo, i);
    }
    return [...earlier];
  });
  const jobPlans: Array<{
    readonly order: number;
    readonly line: number;
    readonly operations: Effect.Success<ReturnType<typeof planJob>>;
  }> = [];
  let processed = 0;

  const loadOrder = Effect.fn("seed.loadOrder")(function* (order: PlannedOrder, index: number) {
    const { customer, orderDate, dueOn, stage, shipDate, split, rng } = order;
    let orderNo: number | undefined;
    let named = false;
    const placed: Array<PlannedOrder["lines"][number] & { lineId: number; woNo: number }> = [];
    const charges: Array<{ description: string; value: number }> = [];
    for (const line of order.lines) {
      const created = yield* client.createOrderFromSpec({
        specNo: line.spec.specNo,
        quantity: line.quantity,
        dueOn,
        customerPo: order.customerPo,
        ...(orderNo === undefined ? { orderDate } : { orderNo }),
      });
      orderNo = created.order.orderNo;
      named = created.order.deliveryAddressId !== null;
      placed.push({ ...line, lineId: created.line.id, woNo: created.line.worksOrderNo! });
      if (!line.firstOrder) continue;
      const { dieRef, colours } = line.spec;
      if (dieRef) {
        charges.push({ description: `Cutting die ${dieRef}`, value: rng.int(35, 95) * 10 });
      }
      if (colours > 0) {
        charges.push({ description: "Print plates", value: colours * 140 + rng.int(0, 8) * 10 });
      }
    }
    if (rng.chance(0.1) && customer.deliveryCode === "CARRIER") {
      charges.push({
        description: `Freight, zone ${customer.zoneCode.slice(1)}`,
        value: rng.int(9, 30) * 5,
      });
    }
    if (charges.length > 0) yield* client.setOrderCharges({ orderNo: orderNo!, charges });

    if (stage === "cancelled") {
      for (const { lineId } of placed) yield* client.cancelOrderLine({ lineId });
      return;
    }

    // Goods for a named delivery address sometimes ship on a blind note (no RL name on it).
    const blind = named && rng.chance(0.35);
    // Before the first despatch, wait for earlier orders of the same specs to finish, giving
    // up this order's place meanwhile.
    let earlier = waitsFor[index]!;
    const afterEarlierOrders = Effect.suspend(() => {
      if (earlier.length === 0) return Effect.void;
      const wait = Effect.forEach(earlier, (j) => Deferred.await(loaded[j]!), { discard: true });
      earlier = [];
      return lanes.release(1).pipe(Effect.andThen(wait), Effect.ensuring(lanes.take(1)));
    });
    const despatch = (
      day: IsoDate,
      lines: Parameters<typeof client.createDespatch>[0]["lines"],
    ) => {
      const haulier = {
        PICKUP: () => "Customer pickup",
        OWN: () => HAULIERS[0]!,
        CARRIER: () => rng.pick(HAULIERS.slice(1)),
      }[customer.deliveryCode]();
      return Effect.andThen(
        afterEarlierOrders,
        stamped(
          at(day, 13.5),
          client.createDespatch({
            customerCode: customer.code,
            blind,
            despatchDate: day,
            haulier,
            lines,
          }),
          (note) => byReference(`BOL ${note.despatchNo}`),
        ),
      );
    };

    if (stage === "shipped") {
      const made: Array<number> = [];
      for (const { woNo, spec, quantity, from, to, issues } of placed) {
        yield* client.markJobSheetPrinted({ woNo });
        made.push(yield* runJob(woNo, spec, quantity, from, to, { rng, issues }));
      }
      if (split) {
        const first = placed.map((l) => ({
          salesOrderLineId: l.lineId,
          quantity: Math.round(l.quantity * split.fraction),
        }));
        yield* despatch(shipDate, first);
        if (split.secondDate < today) {
          yield* despatch(
            split.secondDate,
            first.map((l, i) => ({ ...l, quantity: placed[i]!.quantity - l.quantity })),
          );
        }
        return;
      }
      // Within the over/under allowance (10%): the overs made usually ship too, and now
      // and then a load goes a little short and closes the line.
      const load = placed.map(({ lineId: salesOrderLineId, quantity }, i) => {
        if (made[i]! > quantity && rng.chance(0.6)) return { salesOrderLineId, quantity: made[i]! };
        if (!rng.chance(0.06)) return { salesOrderLineId, quantity };
        const short = Math.round(quantity * rng.between(0.93, 0.98));
        return { salesOrderLineId, quantity: short, completeLine: true };
      });
      yield* despatch(shipDate, load);
      return;
    }

    // Open: a job not started, part-run, or finished and waiting to ship.
    for (const [line, { woNo, spec, quantity, millBoard, from, to, issues }] of placed.entries()) {
      if (stage !== "open" || rng.chance(0.6)) yield* client.markJobSheetPrinted({ woNo });
      if (millBoard) {
        const partId = yield* jobBoardPart(spec);
        const sheets = roundUp(quantity * 1.05, 10);
        const po = yield* client.createPurchaseOrder({
          type: "board",
          supplierCode: spec.mill.supplierCode,
          orderDate: earlierDay(weekdayOnOrAfter(addDays(orderDate, 1)), today),
          notes: `Board for job ${woNo}`,
          lines: [
            {
              partId,
              quantity: sheets,
              price: spec.mill.pricePerMsf,
              dueOn: addWorkingDays(orderDate, 4),
              worksOrderNo: woNo,
            },
          ],
        });
        const receivedOn = addWorkingDays(orderDate, 3);
        if (stage !== "open" && receivedOn <= yesterday) {
          yield* tools.receive(po.poNo, receivedOn, 10, adviceNo(rng), [
            { poLineId: po.lines[0]!.id, quantity: sheets },
          ]);
          const received = yield* sql`
            SELECT id, quantity::float8 AS quantity FROM pallets
            WHERE part_id = ${partId} AND works_order_no = ${woNo} AND quantity > 0
          `.pipe(readPallets);
          for (const pallet of received) {
            yield* issueBoard(woNo, pallet.id, pallet.quantity, at(receivedOn, 14));
          }
        }
      }
      if (stage !== "open") {
        const firstOnly = stage === "in_progress";
        yield* runJob(woNo, spec, quantity, from, to, { firstOnly, rng, issues });
      }
      if (stage === "complete") continue;
      let planFrom: IsoDate;
      if (stage === "in_progress") {
        planFrom = addWorkingDays(today, rng.int(0, 2));
      } else {
        const earliest = weekdayOnOrAfter(today);
        const span = daysBetween(earliest, addWorkingDays(dueOn, -2));
        planFrom = addDays(earliest, rng.int(0, Math.max(0, Math.min(9, span))));
      }
      jobPlans.push({ order: index, line, operations: yield* planJob(woNo, planFrom) });
    }
    if (stage === "complete" && dueOn < today && rng.chance(0.3)) {
      const part = placed.map((l) => ({
        salesOrderLineId: l.lineId,
        quantity: Math.round(l.quantity * 0.6),
      }));
      yield* despatch(yesterday, part);
    }
  });

  // Sundries are used up month by month on their own, alongside the orders.
  const sundryRandom = makeRandom(20_261_213);
  yield* Effect.all(
    [
      monthlyConsumption(sundryRandom).pipe(
        Effect.andThen(flush(sundryItems, yesterday, sundryRandom)),
      ),
      Effect.forEach(
        plan,
        Effect.fnUntraced(function* (order, index) {
          yield* lanes.withPermits(1)(loadOrder(order, index));
          yield* Deferred.succeed(loaded[index]!, undefined);
          processed++;
          if (processed % 50 === 0) yield* Effect.log(`  ${processed} orders`);
        }),
        { concurrency: "unbounded", discard: true },
      ),
    ],
    { concurrency: "unbounded", discard: true },
  );

  // Open jobs onto the machine schedule, in plan order.
  const slots = new Map<string, number>();
  const calls = jobPlans
    .toSorted((a, b) => a.order - b.order || a.line - b.line)
    .flatMap((job) => job.operations)
    .map((op) => {
      const key = `${op.machineCode}|${op.plannedOn}`;
      const sequenceOnDay = (slots.get(key) ?? 0) + 1;
      slots.set(key, sequenceOnDay);
      return { ...op, sequenceOnDay, pushLater: false };
    });
  yield* Effect.forEach(
    groupBy(calls, (call) => call.machineCode).values(),
    (ofMachine) =>
      Effect.forEach(ofMachine, ({ machineCode: _, ...call }) => client.planOperation(call), {
        discard: true,
      }),
    sideBySide,
  );

  // A short week in stores: a few items end below their minimum, with a reorder raised.
  for (const item of [boards[1]!, boards[4]!, sundryItems[0]!, sundryItems[4]!]) {
    const over = (yield* freeStock(item.partId)) - Math.floor(item.minStock * 0.6);
    if (over > 0) yield* consume(item.partId, over, at(yesterday, 16));
    yield* reorder(item, yesterday, random);
  }

  // ---- call-offs, outwork, bought-in, POs, status links, proofs of delivery -------------

  const features = { ...tools, random, specs, runJob, increaseId: increase.id };
  yield* seedOrderFeatures(features);

  // ---- invoices: print and post, credit notes, manual invoices --------------------------

  yield* Effect.log("Invoice issue and posting runs, credit notes, manual invoices");
  const advanceInvoices = Effect.gen(function* () {
    const waiting = yield* sql`
      SELECT invoice_no AS "invoiceNo", invoice_date::text AS "invoiceDate" FROM invoices
      WHERE customer_code IN ${codes} AND status = 'pending'
      ORDER BY invoice_no
    `.pipe(readInvoices);
    const upTo = (day: string) => waiting.filter((i) => i.invoiceDate <= day);
    for (const batch of Arr.chunksOf(upTo(addDays(today, -3)), 100)) {
      yield* client.issueInvoices({ invoiceNos: batch.map((i) => i.invoiceNo) });
    }
    const byMonth = groupBy(upTo(addDays(today, -12)), (i) => i.invoiceDate.slice(0, 7));
    for (const [month, invoices] of byMonth) {
      for (const batch of Arr.chunksOf(invoices, 100)) {
        yield* client.markInvoicesPosted({
          invoiceNos: batch.map((i) => i.invoiceNo),
          postingRef: `GL-${month}`,
        });
      }
    }
  });
  yield* advanceInvoices;

  // Invoice numbers depend on which orders loaded first, so pick by date and account.
  const posted = yield* sql`
    SELECT invoice_no AS "invoiceNo", invoice_date::text AS "invoiceDate" FROM invoices
    WHERE customer_code IN ${codes} AND status = 'posted' AND type = 'invoice'
    ORDER BY invoice_date, customer_code, goods_total, invoice_no
  `.pipe(readInvoices);
  const creditReasons = [
    "Damaged in transit: two pallets crushed",
    "Print registration out on part of the run",
    "Short shipped against the delivery note",
    "Wrong board grade on part of the order",
    "Price correction: quoted price not applied",
    "Boxes failed the customer's compression test",
  ];
  for (const [i, narrative] of creditReasons.entries()) {
    // Four credits spread over the year (posted by now), two on recent invoices: one
    // printed, one still awaiting print.
    const invoice =
      posted[i >= 4 ? posted.length - 6 + i : Math.floor(((i + 0.5) / 4) * (posted.length - 2))];
    if (!invoice) continue;
    const { invoiceNo } = invoice;
    const invoiceDate = invoice.invoiceDate as IsoDate;
    const detail = yield* client.getInvoice({ invoiceNo });
    const line = detail.lines.find((l) => l.quantity > 0)!;
    const creditOn =
      i === 4
        ? addDays(today, -5)
        : i === 5
          ? yesterday
          : earlierDay(addDays(invoiceDate, random.int(4, 20)), yesterday);
    yield* client.createCreditNote({
      invoiceNo,
      narrative,
      // A weekend steps back a day or two, never to before the invoice.
      creditDate: laterDate(weekdayOnOrBefore(creditOn), invoiceDate),
      goodsBack: (["restocked", "scrapped", "not_returned"] as const)[i % 3]!,
      lines: [
        {
          invoiceLineId: line.id,
          quantity: Math.max(1, Math.round(line.quantity * random.between(0.05, 0.25))),
        },
      ],
    });
  }

  const charge = (
    customerCode: string,
    invoiceDate: IsoDate,
    narrative: string,
    line: { readonly quantity: number; readonly price: number; readonly description?: string },
  ) =>
    client.createManualInvoice({
      customerCode,
      invoiceDate,
      narrative,
      lines: [{ description: narrative, ...line }],
    });
  const daysAgo = (days: number) => weekdayOnOrBefore(addDays(today, -days));
  yield* charge("ZZNORTHWD", daysAgo(200), "Storage of finished goods, 6 weeks", {
    quantity: 12,
    price: 18,
  });
  yield* charge("ZZGRANITE", daysAgo(95), "Rush setup charge", { quantity: 1, price: 275 });
  yield* charge("ZZMAPLERG", daysAgo(20), "Replacement cutting die", { quantity: 1, price: 640 });
  yield* charge("ZZSUNFLD", daysAgo(2), "Pallet deposit", { quantity: 40, price: 12.5 });
  const mistake = yield* charge("ZZCOPPERK", yesterday, "Tooling charge", {
    description: "Print plates",
    quantity: 1,
    price: 380,
  });
  yield* client.voidInvoice({
    invoiceNo: mistake.invoiceNo,
    reason: "Raised against the wrong account",
  });
  yield* advanceInvoices;

  // ---- account status changes that came after the history ----------------------------

  for (const { code, since } of customers) {
    if (since) yield* client.updateCustomer({ code, ...since });
  }

  // ---- crew -------------------------------------------------------------------------

  yield* Effect.log("Machine crews for this week and next");
  const thisMonday = addDays(today, 1 - isoWeekday(today));
  for (const weekOf of [thisMonday, addDays(thisMonday, 7)]) {
    for (const [machineCode, operatorCodes] of machineCrews) {
      yield* client.setMachineCrew({ weekOf, machineCode, operatorCodes });
    }
  }

  // ---- quoting ------------------------------------------------------------------------

  yield* Effect.log("Board price books and quotes");
  yield* loadQuotingSeed;
  yield* seedLateFeatures(features);

  // ---- what the staff screens will read ----------------------------------------------

  const seeded = new Set<string | null>(customers.map((c) => c.code));
  const mine = <A extends { readonly customerCode: string | null }>(rows: ReadonlyArray<A>) =>
    rows.filter((row) => seeded.has(row.customerCode));
  const openOrders = mine(yield* client.listSalesOrders({ status: "open", limit: 500 }));
  const pending = mine(yield* client.listInvoices({ status: "pending", limit: 500 }));
  const recent = mine(
    yield* client.listInvoices({ from: addDays(today, -30), to: today, limit: 500 }),
  );
  const jobs = mine(yield* client.listWorksOrders({ outstandingOnly: true, limit: 500 }));
  const schedule = yield* client.machineSchedule({ from: today, to: addDays(today, 14) });
  const scheduled = mine(schedule.operations);
  yield* Effect.log(
    `Service check: listSalesOrders(open) ${openOrders.length}, ` +
      `listInvoices(pending) ${pending.length}, ` +
      `listInvoices(last 30 days) ${recent.length}, ` +
      `listWorksOrders(outstanding) ${jobs.length}, ` +
      `machineSchedule(next 14 days) ${scheduled.length} operations on ` +
      `${new Set(scheduled.map((op) => op.machineCode)).size} machines`,
  );
});
