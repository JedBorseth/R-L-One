import {
  businessDate,
  type CustomerCode,
  type IsoDate,
  partitionEntryDesign,
  partitionPiecesFor,
  RlOneRpcs,
} from "@rl-one/domain";
import { defaultBoxesRates, partitionSetsOnSheet } from "@rl-one/domain/quoting";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import {
  addDays,
  addWorkingDays,
  at,
  COLOURS,
  customers,
  daysBetween,
  earlierDay,
  FIRST_NAMES,
  flutes,
  freightZones,
  HAULIERS,
  JOB_TITLES,
  LAST_NAMES,
  laterDay,
  machineCrews,
  machines,
  makeRandom,
  marketSeason,
  materials,
  OPERATORS,
  place,
  type Random,
  REPS,
  referenceCodes,
  repEmail,
  SEASON,
  type SeedCustomer,
  type SeedProduct,
  type StyleKey,
  sixteenths,
  stockBoards,
  styles,
  sundries,
  suppliers,
  weekdayOnOrAfter,
  weekdayOnOrBefore,
} from "./catalogue.ts";
import { type FeatureContext, seedLateFeatures, seedOrderFeatures } from "./features.ts";
import { loadQuotingSeed } from "./quoting.ts";

const iso = (day: string) => day as IsoDate;
const account = (code: string) => code as CustomerCode;
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeNumbers = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Number })));
const decodePallets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, quantity: Schema.Number })),
);
const decodeInvoices = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ invoiceNo: Schema.Int, invoiceDate: Schema.String })),
);

/** Target number of sales orders over the 12 months. */
const ORDER_COUNT = 250;
/**
 * How many sales orders load at once. Staging's seed runs far from its database, so its time
 * is round trips; seed.ts sizes the connection pool above this.
 */
export const ORDER_CONCURRENCY = 12;
/** Each sales order's own random numbers, so they do not depend on what loads alongside it. */
const orderRandom = (index: number) => makeRandom(20_261_211 + Math.imul(index + 1, 0x9e3779b1));
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "");
const round2 = (n: number) => Math.round(n * 100) / 100;
const roundUp = (n: number, step: number) => Math.ceil(n / step) * step;

/** Inch parts → sixteenths, rounded on the running total so they add up to the rounded sum. */
const partsIn16ths = (parts: ReadonlyArray<number>) => {
  let run = 0;
  let prev = 0;
  return parts.map((part) => {
    run += part;
    const at = sixteenths(run);
    const out = at - prev;
    prev = at;
    return out;
  });
};

/**
 * A slotted box (RSC or FOL) laid out as the quoting engine lays it out: inside sizes plus the
 * flute's allowances, flap | depth | flap across the blank width, and glue tab | W | L | W | L
 * along its length with the closing panel a board's caliper short. Blank sizes in inches,
 * scores in sixteenths.
 */
const slottedLayout = (
  flaps: "RSC" | "FOL",
  flute: string,
  [l, w, d]: readonly [number, number, number],
  glueTab: number,
) => {
  const allow = defaultBoxesRates().allow;
  const a = allow[flute] ?? allow.C!;
  const [L, W, D] = [l + a.l, w + a.w, d + a.d];
  const flap = flaps === "FOL" ? W : W / 2;
  const millScores16ths = partsIn16ths([flap, D, flap]);
  const crossScores16ths = partsIn16ths([glueTab, W, L, W, L - a.cal]);
  const total = (parts: ReadonlyArray<number>) => parts.reduce((x, y) => x + y, 0) / 16;
  return {
    blankWidth: total(millScores16ths),
    blankLength: total(crossScores16ths),
    millScores16ths,
    crossScores16ths,
  };
};

const CONTACT_NOTES = [
  "Called about next quarter's volumes.",
  "Visited the plant; walked their packing line.",
  "Emailed samples feedback request.",
  "Reviewed open quotes on a call.",
];

export interface SpecInfo {
  readonly specNo: string;
  readonly customer: SeedCustomer;
  readonly product: SeedProduct;
  readonly breaks: ReadonlyArray<number>;
  readonly palletQty: number;
  /** Index into `stockBoards` and blanks per sheet, when cut from stock board. */
  readonly stockBoard: { readonly index: number; readonly numberOut: number } | null;
  /** Mill board: the grade, its supplier and price, and the blank size in 16ths. */
  readonly board: {
    readonly materialId: number;
    readonly grade: string;
    readonly supplierCode: string;
    readonly pricePerMsf: number;
    readonly width16ths: number;
    readonly length16ths: number;
  };
  readonly dieCut: boolean;
  readonly dieRef: string;
  readonly colours: number;
  ordered: boolean;
}

type OpenState = "open" | "in_progress" | "complete";

interface PlannedOrder {
  readonly customer: SeedCustomer;
  readonly orderDate: string;
  readonly dueOn: string;
  readonly customerPo: string;
  readonly lines: ReadonlyArray<{ readonly spec: SpecInfo; readonly quantity: number }>;
  readonly fate: "shipped" | "open" | "cancelled";
  readonly shipDate: string;
  /** Shipped in two loads: the first takes `fraction`, the rest goes on `secondDate`. */
  readonly split: { readonly fraction: number; readonly secondDate: string } | null;
  readonly state: OpenState;
}

/**
 * Loads a year of made-up trading through the server's own RPC handlers (the same code the
 * website calls), signed in as the seed user, then back-dates the timestamps a service
 * stamps with `now()`.
 */
export const loadSeed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const random = makeRandom(20_261_211);
  const today = businessDate();
  const yesterday = weekdayOnOrBefore(addDays(today, -1));
  const start = addDays(today, -364);
  const ts = (day: string, hour: number) => {
    const value = at(day, hour);
    return value.getTime() > Date.now() ? new Date() : value;
  };

  // ---- helpers ---------------------------------------------------------------------------

  /**
   * Run `effect`, then date the stock movements it wrote at `when`. While sales orders load
   * concurrently, `only` narrows the update to this call's own movements (by pallet or
   * reference), since other orders write movements at the same time.
   */
  const stamped = <A, E, R>(
    when: Date,
    effect: Effect.Effect<A, E, R>,
    only?: (result: A) => Statement.Fragment,
  ) =>
    Effect.gen(function* () {
      const before = yield* sql`SELECT coalesce(max(id), 0)::float8 AS n FROM stock_movements`.pipe(
        Effect.flatMap(decodeNumbers),
        Effect.orDie,
      );
      const result = yield* effect;
      const after = sql`id > ${before[0]!.n}`;
      yield* sql`
        UPDATE stock_movements
        SET occurred_at = ${when}, moved_on = ${businessDate(when)}::date
        WHERE ${only ? sql.and([after, only(result)]) : after}
      `.pipe(Effect.orDie);
      return result;
    });
  const byPallet = (palletId: number) => sql`pallet_id = ${palletId}`;
  const byReference = (pattern: string) => sql`reference LIKE ${pattern}`;

  const freePallets = (partId: number) =>
    sql`
      SELECT id, quantity::float8 AS quantity FROM pallets
      WHERE part_id = ${partId} AND works_order_no IS NULL AND quantity > 0
      ORDER BY id
    `.pipe(Effect.flatMap(decodePallets), Effect.orDie);

  const contactName = () => [random.pick(FIRST_NAMES), random.pick(LAST_NAMES)] as const;

  // ---- master data -----------------------------------------------------------------------

  yield* Effect.log("Reference codes, flutes, machines, styles and board grades");
  yield* Effect.forEach(
    referenceCodes,
    (code) =>
      client.upsertReferenceCode({
        kind: code.kind,
        code: code.code,
        description: code.description,
        ...(code.attributes ? { attributes: code.attributes } : {}),
      }),
    { concurrency: ORDER_CONCURRENCY, discard: true },
  );
  for (const zone of freightZones) yield* client.saveFreightZone(zone);
  for (const flute of flutes) yield* client.upsertFlute({ ...flute });

  const existingMachines = new Set(
    (yield* sql`SELECT code AS id FROM machines`.pipe(
      Effect.flatMap(
        Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.String }))),
      ),
      Effect.orDie,
    )).map((row) => row.id),
  );
  // Upsert, so a database that already has the machines gets their current settings.
  for (const m of machines) {
    const input = { ...m, capabilities: [...m.capabilities] };
    if (existingMachines.has(m.code)) yield* client.updateMachine(input);
    else yield* client.createMachine(input);
  }

  const styleIds = new Map<StyleKey, number>();
  for (const style of styles) {
    const found = yield* sql`
      SELECT id FROM styles WHERE style_no = ${style.styleNo} AND flute_code = ${style.fluteCode}
    `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
    const id =
      found[0]?.id ??
      (yield* client.createStyle({
        styleNo: style.styleNo,
        fluteCode: style.fluteCode,
        description: style.description,
        flapRequired: style.flapRequired ?? false,
        twoDimensional: style.twoDimensional ?? false,
        minJobValue: style.minJobValue,
        route: style.route.map((machineCode, i) => ({ seq: 20 + i * 10, machineCode })),
      })).id;
    styleIds.set(style.key, id);
  }

  const materialIds = new Map<string, number>();
  for (const material of materials) {
    const found = yield* sql`SELECT id FROM materials WHERE grade = ${material.grade}`.pipe(
      Effect.flatMap(decodeIds),
      Effect.orDie,
    );
    const id =
      found[0]?.id ??
      (yield* client.createMaterial({
        grade: material.grade,
        fluteCode: material.fluteCode,
        description: material.description,
        lbsPerMsf: material.lbsPerMsf,
      })).id;
    materialIds.set(material.grade, id);
  }

  // ---- suppliers -------------------------------------------------------------------------

  yield* Effect.log(`${suppliers.length} suppliers`);
  const boardSuppliers = new Set(materials.flatMap((m) => m.suppliers));
  for (const [index, supplier] of suppliers.entries()) {
    const domain = `${slug(supplier.name)}.example`;
    const board = boardSuppliers.has(supplier.code);
    yield* client.createSupplier({
      code: supplier.code,
      name: supplier.name,
      addressLines: [`${random.int(10, 990)} Industrial Parkway`],
      ...place(supplier.city),
      postcode: supplier.postcode,
      phone: supplier.phone,
      email: `sales@${domain}`,
      poEmail: `orders@${domain}`,
      taxCode: "HST13",
      isOutworker: supplier.isOutworker ?? false,
      buyerCode: board ? "BRDBUY" : "GENBUY",
      paymentTerms: board ? "Net 30" : "Net 45",
      defaultNominal: board ? "5000" : supplier.isOutworker ? "5200" : "5300",
      notes: supplier.notes,
    });
    const [surname, forename, jobTitle] = supplier.contact;
    yield* client.createSupplierContact({
      supplierCode: supplier.code,
      surname,
      forename,
      jobTitle,
      phone: supplier.phone,
      email: `${forename.toLowerCase()}@${domain}`,
      contactCode: forename.slice(0, 1).toUpperCase() + surname.slice(0, 3).toUpperCase(),
      isMain: true,
    });
    if (index % 2 === 0) {
      const [first, last] = contactName();
      yield* client.createSupplierContact({
        supplierCode: supplier.code,
        surname: last,
        forename: first,
        jobTitle: "Accounts receivable",
        phone: supplier.phone,
        email: `accounts@${domain}`,
        contactCode: first.slice(0, 1).toUpperCase() + last.slice(0, 3).toUpperCase(),
      });
    }
    yield* sql`
      UPDATE suppliers SET created_at = ${at(addDays(start, -random.int(200, 2500)), 10)},
                           updated_at = ${at(addDays(start, -random.int(1, 150)), 10)}
      WHERE code = ${supplier.code}
    `.pipe(Effect.orDie);
  }

  /** Grade and supplier -> supplier material id and its base price. */
  const supplierMaterials = new Map<string, { id: number; price: number }>();
  for (const material of materials) {
    for (const [i, supplierCode] of material.suppliers.entries()) {
      const price = round2(material.pricePerMsf * (1 + i * 0.03));
      const row = yield* client.upsertSupplierMaterial({
        materialId: materialIds.get(material.grade)!,
        supplierCode,
        supplierRef: `${supplierCode.slice(2, 6)}-${material.grade.replace(/[^A-Z0-9]/g, "")}`,
        transportCost: 14,
        bands: [
          { fromFt2: 0, toFt2: 4999, pricePerMsf: price },
          { fromFt2: 5000, toFt2: 24999, pricePerMsf: round2(price * 0.96) },
          { fromFt2: 25000, toFt2: 9_999_999, pricePerMsf: round2(price * 0.92) },
        ],
      });
      supplierMaterials.set(`${material.grade}|${supplierCode}`, { id: row.id, price });
    }
  }

  // ---- stock parts -----------------------------------------------------------------------

  const boardParts: Array<{
    partId: number;
    grade: string;
    deckle: number;
    chop: number;
    supplierCode: string;
    pricePerMsf: number;
    location: string;
    reorderQty: number;
    reorderLevel: number;
    minStock: number;
    pending: { poNo: number; lineId: number; quantity: number; receiveOn: string } | null;
  }> = [];
  for (const board of stockBoards) {
    const material = materials.find((m) => m.grade === board.grade)!;
    const area = (board.deckle * board.chop) / 144;
    const part = yield* client.createPart({
      kind: "board",
      materialId: materialIds.get(board.grade)!,
      deckle16ths: sixteenths(board.deckle),
      chop16ths: sixteenths(board.chop),
      description: `${board.grade} stock sheet ${board.deckle} x ${board.chop}`,
      isStockBoard: true,
      sheetCost: round2((area * material.pricePerMsf) / 1000),
    });
    boardParts.push({
      partId: part.id,
      grade: board.grade,
      deckle: board.deckle,
      chop: board.chop,
      supplierCode: material.suppliers[0]!,
      pricePerMsf: material.pricePerMsf,
      location: board.location,
      reorderQty: 0,
      reorderLevel: 0,
      minStock: 0,
      pending: null,
    });
  }

  const sundryParts: Array<{
    partId: number;
    sundry: (typeof sundries)[number];
    reorderQty: number;
    reorderLevel: number;
    pending: { poNo: number; lineId: number; quantity: number; receiveOn: string } | null;
  }> = [];
  for (const sundry of sundries) {
    const part = yield* client.createPart({
      kind: "other",
      partNo: sundry.partNo,
      description: sundry.description,
      unitCode: "EAC",
      sheetCost: sundry.price,
      minStock: sundry.minStock,
      reorderLevel: Math.round(sundry.minStock * 1.4),
    });
    sundryParts.push({
      partId: part.id,
      sundry,
      reorderQty: sundry.monthlyUse * 6,
      reorderLevel: Math.round(sundry.minStock * 1.4),
      pending: null,
    });
  }

  // ---- customers -------------------------------------------------------------------------

  yield* Effect.log(`${customers.length} customers and prospects`);
  const firstContact = new Map<string, number>();
  const secondAddress = new Map<string, number>();
  for (const customer of customers) {
    const domain = `${slug(customer.name)}.example`;
    const rep = REPS.find(([code]) => code === customer.rep);
    const lastContact = weekdayOnOrBefore(addDays(today, -random.int(2, 40)));
    yield* client.createCustomer({
      code: account(customer.code),
      name: customer.name,
      accountType: customer.prospect ? "prospect" : "customer",
      addressLines: [
        `${random.int(10, 4800)} ${random.pick(["Concession", "Line", "Side", "County"])} Road ${random.int(2, 30)}`,
      ],
      ...place(customer.city),
      postcode: customer.postcode,
      phone: customer.phone,
      email: `purchasing@${domain}`,
      repCode: customer.rep,
      areaCode: customer.area,
      classificationCode: customer.classification,
      marketCode: customer.market,
      sectorCode: customer.sector,
      enquirySourceCode: random.pick(["WEB", "REFERRAL", "TRADESHOW", "COLD"]),
      deliveryCode: customer.delivery,
      zoneCode: customer.zone,
      taxCode: customer.tax,
      creditLimit: customer.creditLimit,
      paymentTerms: customer.prospect
        ? ""
        : random.pick(["Net 30", "Net 30", "Net 45", "2% 10, net 30"]),
      emailInvoices: random.chance(0.6),
      deliveryInstructions: random.pick([
        "",
        "",
        "Dock hours 7:00-15:00",
        "Call 30 minutes before arrival",
      ]),
    });
    const createdOn = customer.prospect
      ? addDays(today, -random.int(20, 120))
      : customer.startDay !== undefined
        ? addDays(start, customer.startDay - random.int(20, 45))
        : addDays(start, -random.int(60, 2400));
    yield* sql`
      UPDATE customers SET created_at = ${at(createdOn, 11)} WHERE code = ${customer.code}
    `.pipe(Effect.orDie);
    // Made-up quote letters (ZZA, ZZB, ...), so seeded quotes read ZZA0001 and never take
    // letters a real customer might want. Letters a test customer already took are skipped:
    // that customer's first quote picks from its name instead.
    yield* client
      .updateCustomer({
        code: account(customer.code),
        itemPrefix: `ZZ${String.fromCharCode(65 + (customers.indexOf(customer) % 26))}`,
      })
      .pipe(Effect.catchTag("ItemPrefixTaken", () => Effect.void));
    for (let i = 0; i < (random.chance(0.5) ? 2 : 1); i++) {
      const [forename, surname] = contactName();
      const contact = yield* client.createContact({
        customerCode: account(customer.code),
        surname,
        forename,
        jobTitle: i === 0 ? random.pick(JOB_TITLES.slice(0, 2)) : random.pick(JOB_TITLES),
        phone: customer.phone,
        email: `${forename.toLowerCase()}.${surname.toLowerCase()}@${domain}`,
      });
      if (i === 0) firstContact.set(customer.code, contact.id);
    }
    yield* client.logCustomerActivity({
      customerCode: account(customer.code),
      occurredOn: iso(lastContact),
      contactId: firstContact.get(customer.code)!,
      outcomeCode: customer.prospect ? "QUOTED" : random.pick(["FOLLOWUP", "QUOTED"]),
      notes: `${rep?.[1] ?? "House"}: ${random.pick(CONTACT_NOTES)}`,
    });
    if (customer.secondAddress) {
      const address = yield* client.createDeliveryAddress({
        customerCode: account(customer.code),
        name: customer.secondAddress,
        addressLines: [`${random.int(10, 990)} Distribution Way`],
        ...place(customer.city),
        postcode: customer.postcode,
        deliveryCode: customer.delivery,
        zoneCode: customer.zone,
      });
      secondAddress.set(customer.code, address.id);
    }
  }
  yield* sql`
    UPDATE contacts c SET created_at = cu.created_at FROM customers cu
    WHERE cu.code = c.customer_code AND cu.code IN ${sql.in(customers.map((c) => c.code))}
  `.pipe(Effect.orDie);

  // ---- specs -----------------------------------------------------------------------------

  yield* Effect.log("Items with quantity breaks");
  // Each spec's details are worked out first, in catalogue order, so they are the same every
  // run; then the specs load alongside each other (only their numbers depend on that order).
  const specPlans = customers.flatMap((customer) =>
    customer.products.map((product, index) => {
      const style = styles.find((s) => s.key === product.style)!;
      const grades = materials.filter((m) => m.fluteCode === style.fluteCode);
      const material = random.pick(grades);
      const supplierCode = random.pick(material.suppliers);
      const supplierMaterial = supplierMaterials.get(`${material.grade}|${supplierCode}`)!;
      const [l, w, d] = product.size;
      const flute = flutes.find((f) => f.code === style.fluteCode)!;
      // Slotted boxes are laid out as the quoting engine lays them out (glue tab on a width
      // panel); other styles keep their catalogue blank.
      const slotted = style.slotted
        ? slottedLayout("RSC", style.fluteCode, [l, w, d], flute.glueFlap16ths / 16)
        : null;
      const [blankLength, blankWidth] = slotted
        ? [slotted.blankLength, slotted.blankWidth]
        : style.blank(l, w, d);
      // A partition is cut from sheets that each give whole partitions.
      const pieces = product.cells ? partitionPiecesFor(...product.cells) : null;
      const partitionsOn = (sheetWidth: number, sheetLength: number) =>
        pieces === null
          ? 0
          : partitionSetsOnSheet(
              {
                h: d,
                longL: l,
                longN: pieces.long.perPartition,
                shortL: w,
                shortN: pieces.short.perPartition,
              },
              sheetWidth,
              sheetLength,
              0,
            ).sets;
      const boardIndex = stockBoards.findIndex(
        (b) =>
          b.grade === material.grade &&
          (pieces
            ? partitionsOn(b.deckle, b.chop) > 0
            : blankWidth <= b.deckle && blankLength <= b.chop),
      );
      const useStock = boardIndex >= 0 && random.chance(0.7);
      const stock = useStock ? stockBoards[boardIndex]! : null;
      // Ordered to size, one partition's pieces lie one above another on their sheet.
      const partitionSheet = pieces
        ? stock
          ? { width: stock.deckle, length: stock.chop }
          : { width: d * (pieces.long.perPartition + pieces.short.perPartition), length: l }
        : null;
      const partition =
        pieces && partitionSheet
          ? partitionEntryDesign({
              cellsAlong: product.cells![0],
              cellsAcross: product.cells![1],
              length16ths: sixteenths(l),
              width16ths: sixteenths(w),
              height16ths: sixteenths(d),
              ...pieces,
              method: "slotted",
              sheetWidth16ths: sixteenths(partitionSheet.width),
              sheetLength16ths: sixteenths(partitionSheet.length),
              partitionsPerSheet: partitionsOn(partitionSheet.width, partitionSheet.length),
              stock: stock !== null,
            })
          : null;
      const outDeckle =
        partition?.numberOutDeckle ?? (stock ? Math.floor(stock.deckle / blankWidth) : 1);
      const outChop =
        partition?.numberOutChop ?? (stock ? Math.floor(stock.chop / blankLength) : 1);
      const blankArea = (blankLength * blankWidth) / 144;
      const boardEach = stock
        ? (((stock.deckle * stock.chop) / 144) * material.pricePerMsf) /
          1000 /
          (outDeckle * outChop)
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
      const markup =
        { A: 24, B: 30, C: 36 }[customer.classification] + Math.round(random.between(-3, 3));
      const palletQty = Math.max(
        50,
        roundUp(2400 / blankArea / Math.max(1, flute.thickness16ths / 2), 25),
      );
      const short = customer.code.slice(2, 6);
      const dieRef = style.dieCut ? `D-${short}${index + 1}` : "";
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
        numberOutDeckle: outDeckle,
        numberOutChop: outChop,
        dieCut: style.dieCut,
        dieRef,
        ...(stock
          ? { stockBoardPartId: boardParts[boardIndex]!.partId }
          : { supplierMaterialId: supplierMaterial.id }),
        blankWidth16ths: sixteenths(blankWidth),
        blankLength16ths: sixteenths(blankLength),
        ...(slotted
          ? { millScores16ths: slotted.millScores16ths, crossScores16ths: slotted.crossScores16ths }
          : {}),
        ...(partition ?? {}),
        printed,
        ...(printed
          ? {
              printMethod: "flexo" as const,
              printRef: `ART-${short}-${index + 1}`,
              colours: COLOURS.slice(0, colours),
            }
          : {}),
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
        ...(firstContact.has(customer.code) ? { contactId: firstContact.get(customer.code)! } : {}),
        ...(secondAddress.has(customer.code) && random.chance(0.4)
          ? { deliveryAddressId: secondAddress.get(customer.code)! }
          : {}),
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
        stockBoard: stock ? { index: boardIndex, numberOut: outDeckle * outChop } : null,
        board: {
          materialId: materialIds.get(material.grade)!,
          grade: material.grade,
          supplierCode,
          pricePerMsf: supplierMaterial.price,
          width16ths: sixteenths(partitionSheet?.width ?? blankWidth),
          length16ths: sixteenths(partitionSheet?.length ?? blankLength),
        },
        dieCut: style.dieCut,
        dieRef,
        colours,
        ordered: false,
      };
      const qtyBreaks = breaks.map((quantity, i) => ({
        quantity,
        totalCostPer1000: round2((boardEach + convertEach) * 1000 * [1.12, 1, 0.93][i]!),
        markupPct: markup,
      }));
      return { input, qtyBreaks, createdOn, info };
    }),
  );
  const specs: Array<SpecInfo> = yield* Effect.forEach(
    specPlans,
    ({ input, qtyBreaks, createdOn, info }) =>
      Effect.gen(function* () {
        const { specNo } = yield* client.createSpec(input);
        yield* client.setSpecQtyBreaks({ specNo, breaks: qtyBreaks });
        const quote = info.product.quote;
        if (quote === "unapproved") {
          yield* client.setSpecStatus({ specNo, status: "unapproved" });
        } else if (quote === "dead") {
          yield* client.setSpecStatus({ specNo, status: "dead", lostReasonCode: "PRICE" });
        } else if (quote === undefined) {
          yield* client.setSpecStatus({ specNo, status: "approved" });
        }
        yield* sql`UPDATE specs SET created_at = ${at(createdOn, 14)} WHERE item_no = ${specNo}`.pipe(
          Effect.orDie,
        );
        yield* sql`
          UPDATE spec_versions SET created_at = ${at(createdOn, 14)}, updated_at = ${at(createdOn, 15)}
          WHERE spec_id = (SELECT id FROM specs WHERE item_no = ${specNo})
        `.pipe(Effect.orDie);
        return { ...info, specNo };
      }),
    { concurrency: ORDER_CONCURRENCY },
  );

  // Samples for some quotes, CRM tasks for prospects and accounts.
  for (const spec of specs.filter((s) => s.product.quote === "pending").slice(0, 4)) {
    const requestedOn = weekdayOnOrBefore(addDays(today, -random.int(5, 20)));
    const sample = yield* client.createSpecSample({
      specNo: spec.specNo,
      requestedBy: REPS.find(([code]) => code === spec.customer.rep)?.[1] ?? "House",
      requestedOn: iso(requestedOn),
      dueOn: iso(addWorkingDays(requestedOn, 5)),
      quantity: random.pick([5, 10, 25]),
      notes: "Plain samples for fit test",
    });
    if (random.chance(0.5)) {
      yield* client.sendSpecSample({
        id: sample.id,
        sentOn: iso(addWorkingDays(requestedOn, 4)),
        sentVia: "Courier",
      });
      yield* client.replySpecSample({
        id: sample.id,
        status: "approved",
        repliedBy: "Customer",
        repliedOn: iso(addWorkingDays(requestedOn, 6)),
        replyNotes: "Fit is good, please quote print",
      });
    }
  }
  // The tooling register: a die or plate set for every die and print reference the specs
  // name, spread over the shelves, a few worn or damaged.
  const toolRefs = yield* sql<{ kind: "die" | "plate"; number: string; colours: Array<string> }>`
    SELECT DISTINCT 'die' AS kind, v.die_ref AS number, '{}'::text[] AS colours
    FROM specs s JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
    WHERE s.customer_code IN ${sql.in(specs.map((x) => x.customer.code))} AND v.die_ref <> ''
    UNION ALL
    SELECT DISTINCT 'plate', v.print_ref, v.colours
    FROM specs s JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
    WHERE s.customer_code IN ${sql.in(specs.map((x) => x.customer.code))} AND v.print_ref <> ''
    ORDER BY 1, 2
  `.pipe(Effect.orDie);
  yield* Effect.forEach(
    toolRefs.entries(),
    ([i, tool]) => {
      const die = tool.kind === "die";
      return client.createTooling({
        kind: tool.kind,
        number: tool.number,
        description: die ? "Steel rule cutting die" : "Flexo plate set",
        ...(die ? { dieType: i % 4 === 0 ? "rotary" : "flatbed", numberUp: 1 + (i % 3) } : {}),
        ...(die ? {} : { colours: tool.colours }),
        location: die ? `Shelf ${1 + (i % 24)} ${"ABCD"[i % 4]}` : `Plate rack ${1 + (i % 6)}`,
        maker: die ? "ZZ Die Works" : "ZZ Plate Co",
        condition: i % 11 === 5 ? "damaged" : i % 5 === 2 ? "worn" : "good",
        ...(i % 11 === 5 ? { conditionNote: "Rule lifting on one corner" } : {}),
      });
    },
    { concurrency: ORDER_CONCURRENCY, discard: true },
  );

  const taskNotes = {
    CALL: "Check in on upcoming volumes",
    VISIT: "Plant visit: review packaging line",
    QUOTE: "Chase the outstanding quote",
    SAMPLE: "Ask for feedback on the samples",
  } as const;
  for (const [i, customer] of customers.entries()) {
    if (!customer.prospect && i % 3 !== 0) continue;
    const type = customer.prospect ? random.pick(["QUOTE", "SAMPLE", "VISIT"] as const) : "CALL";
    const task = yield* client.createCrmTask({
      customerCode: account(customer.code),
      taskTypeCode: type,
      assignedTo: repEmail(customer.rep),
      dueOn: iso(weekdayOnOrAfter(addDays(today, random.int(-6, 18)))),
      notes: taskNotes[type],
      ratingPct: customer.prospect ? random.pick([25, 50, 75]) : null,
    });
    yield* sql`
      UPDATE crm_tasks SET created_at = ${at(addDays(today, -random.int(7, 40)), 10)}
      WHERE id = ${task.id}
    `.pipe(Effect.orDie);
    if (!customer.prospect && random.chance(0.4)) {
      yield* client.completeCrmTask({ id: task.id, completionNote: "Spoke with purchasing" });
      yield* sql`
        UPDATE crm_tasks SET completed_at = ${at(addDays(today, -random.int(1, 6)), 15)}
        WHERE id = ${task.id}
      `.pipe(Effect.orDie);
    }
  }

  // ---- a customer price increase, ten weeks ago --------------------------------------

  // Applied before the year's orders go in, so orders from its effective date on are priced
  // with it (and remember the price before it, for a roll-back).
  const increaseOn = weekdayOnOrBefore(addDays(today, -70));
  const increased = customers.filter(
    (c, i) => c.volume > 0 && c.endDay === undefined && !c.finalCreditStatus && i % 3 === 1,
  );
  const increase = yield* client.savePriceIncrease({
    kind: "customer",
    name: "Spring board cost increase",
    effectiveDate: iso(increaseOn),
    defaultPct: 6,
    notes: "Mill board prices up; passed on to customers on the 6% default.",
    customers: increased.map((c, i) => ({
      customerCode: account(c.code),
      pct: i === 0 ? 4 : 6,
      reason: i === 0 ? "Contract caps increases at 4%" : "",
    })),
  });
  yield* client.applyPriceIncrease({ id: increase.id });
  yield* sql`
    UPDATE price_increases
    SET created_at = ${at(addDays(increaseOn, -24), 10)},
        applied_at = ${at(addDays(increaseOn, -14), 11)}
    WHERE id = ${increase.id}
  `.pipe(Effect.orDie);

  // ---- plan the year's orders (pure) --------------------------------------------------

  const orderable = specs.filter((s) => s.product.quote === undefined && s.customer.volume > 0);
  const days: Array<{ day: string; weight: number; offset: number }> = [];
  for (let offset = 0; offset <= 364; offset++) {
    const day = addDays(start, offset);
    if (weekdayOnOrAfter(day) !== day) continue;
    const month = Number(day.slice(5, 7));
    days.push({ day, offset, weight: SEASON[month]! * (0.8 + 0.4 * (offset / 364)) });
  }
  const totalWeight = days.reduce((sum, d) => sum + d.weight, 0);
  const plan: Array<PlannedOrder> = [];
  for (const { day, weight, offset } of days) {
    const expected = (ORDER_COUNT * weight) / totalWeight;
    const count = Math.floor(expected) + (random.chance(expected % 1) ? 1 : 0);
    const month = Number(day.slice(5, 7));
    for (let n = 0; n < count; n++) {
      const eligible = customers.filter(
        (c) =>
          c.volume > 0 &&
          (c.startDay ?? 0) <= offset &&
          offset <= (c.endDay ?? 999) &&
          orderable.some((s) => s.customer === c && (s.product.introDay ?? 0) <= offset),
      );
      const customer = random.weighted(eligible, (c) => c.volume * marketSeason(c.market, month));
      const available = orderable.filter(
        (s) => s.customer === customer && (s.product.introDay ?? 0) <= offset,
      );
      const lineCount = Math.min(
        available.length,
        random.chance(0.72) ? 1 : random.chance(0.75) ? 2 : 3,
      );
      const chosen: Array<SpecInfo> = [];
      while (chosen.length < lineCount) {
        const spec = random.pick(available);
        if (!chosen.includes(spec)) chosen.push(spec);
      }
      // Mostly the middle quantity break.
      const lines = chosen.map((spec) => ({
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
      const fate: PlannedOrder["fate"] =
        day < addDays(today, -30) && random.chance(0.02)
          ? "cancelled"
          : shipDate < today && !late
            ? "shipped"
            : "open";
      const split =
        fate === "shipped" && random.chance(0.08)
          ? {
              fraction: random.between(0.5, 0.7),
              secondDate: addWorkingDays(shipDate, random.int(2, 5)),
            }
          : null;
      const elapsed = daysBetween(day, today) / Math.max(1, daysBetween(day, dueOn));
      const state: OpenState =
        dueOn < today
          ? random.chance(0.5)
            ? "complete"
            : "in_progress"
          : elapsed >= 0.7
            ? "complete"
            : elapsed >= 0.3
              ? "in_progress"
              : "open";
      plan.push({
        customer,
        orderDate: day,
        dueOn,
        customerPo: `PO${random.int(10000, 99999)}`,
        lines,
        fate,
        shipDate,
        split,
        state,
      });
    }
  }
  yield* Effect.log(
    `Planned ${plan.length} sales orders from ${start} to ${today} ` +
      `(${plan.filter((o) => o.fate === "open").length} open)`,
  );

  // Stock board levels from the year's planned usage: two or three reorders a year.
  for (const [index, board] of boardParts.entries()) {
    const usage = plan
      .filter((o) => o.fate !== "cancelled")
      .flatMap((o) => o.lines)
      .filter((l) => l.spec.stockBoard?.index === index)
      .reduce((sum, l) => sum + Math.ceil((l.quantity / l.spec.stockBoard!.numberOut) * 1.04), 0);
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
  const openingQty = (board: (typeof boardParts)[number]) =>
    Math.max(250, roundUp(board.reorderQty * 0.9, 50));
  /** Stock board pallet ids, by the names the replenishment plan below gives them. */
  const boardPallets = new Map<string, number>();
  const opening = (input: Parameters<typeof client.adjustStock>[0]) =>
    stamped(
      at(openingDay, 16),
      client.adjustStock({ ...input, confirmSharedStock: true }),
      (pallet) => byPallet(pallet.id),
    );
  yield* Effect.forEach(
    boardParts.entries(),
    ([index, board]) =>
      opening({
        partId: board.partId,
        quantityDelta: openingQty(board),
        reasonCode: "COUNT",
        reasonText: "Opening stock count",
        locationCode: board.location,
        palletTypeCode: "STD",
      }).pipe(Effect.map((pallet) => boardPallets.set(`opening ${index}`, pallet.id))),
    { concurrency: ORDER_CONCURRENCY, discard: true },
  );
  yield* Effect.forEach(
    sundryParts,
    (sundry) =>
      opening({
        partId: sundry.partId,
        quantityDelta: Math.round(sundry.sundry.monthlyUse * 2.5),
        reasonCode: "COUNT",
        reasonText: "Opening stock count",
        locationCode: "STORES",
      }),
    { concurrency: ORDER_CONCURRENCY, discard: true },
  );

  /**
   * Receive a replenishment PO in full (or 70% first, the rest a few days later), on pallets
   * of `palletSize`; board (`palletSize` null) comes in as one total of sheets.
   */
  const receive = Effect.fn("seed.receive")(function* (
    item: { pending: { poNo: number; lineId: number; quantity: number; receiveOn: string } | null },
    palletSize: number | null,
    rng: Random,
  ) {
    const pending = item.pending!;
    const partial = pending.quantity >= 1000 && rng.chance(0.12);
    const quantity = partial ? roundUp(pending.quantity * 0.7, 50) : pending.quantity;
    const pallets: Array<{ quantity: number }> = [];
    for (let left = quantity; palletSize !== null && left > 0; left -= palletSize) {
      pallets.push({ quantity: Math.min(palletSize, left) });
    }
    yield* stamped(
      at(pending.receiveOn, 9.5),
      client.receiveGoods({
        poNo: pending.poNo,
        receivedOn: iso(pending.receiveOn),
        supplierAdviceNo: `ADV-${rng.int(100000, 999999)}`,
        lines: [{ poLineId: pending.lineId, quantity, ...(pallets.length > 0 ? { pallets } : {}) }],
      }),
      () => byReference(`% / PO ${pending.poNo}`),
    );
    item.pending = partial
      ? {
          ...pending,
          quantity: pending.quantity - quantity,
          receiveOn: addWorkingDays(pending.receiveOn, rng.int(2, 4)),
        }
      : null;
  });

  const flushSundries = Effect.fn("seed.flushSundries")(function* (day: string, rng: Random) {
    for (const sundry of sundryParts) {
      while (
        sundry.pending &&
        sundry.pending.receiveOn <= day &&
        sundry.pending.receiveOn < today
      ) {
        yield* receive(sundry, Math.max(10, Math.round(sundry.reorderQty / 2)), rng);
      }
    }
  });

  const flushReceipts = Effect.fn("seed.flushReceipts")(function* (day: string) {
    for (const board of boardParts) {
      while (board.pending && board.pending.receiveOn <= day && board.pending.receiveOn < today) {
        yield* receive(board, null, random);
      }
    }
    yield* flushSundries(day, random);
  });

  const freeStock = (partId: number) =>
    freePallets(partId).pipe(Effect.map((rows) => rows.reduce((sum, p) => sum + p.quantity, 0)));

  const boardReorder = (board: (typeof boardParts)[number], day: string) => ({
    type: "board" as const,
    supplierCode: board.supplierCode,
    orderDate: iso(day),
    notes: "Stock board replenishment",
    lines: [
      {
        partId: board.partId,
        quantity: board.reorderQty,
        price: board.pricePerMsf,
        dueOn: iso(addWorkingDays(day, 5)),
      },
    ],
  });

  const reorderBoard = Effect.fn("seed.reorderBoard")(function* (
    board: (typeof boardParts)[number],
    day: string,
  ) {
    if (board.pending || (yield* freeStock(board.partId)) > board.reorderLevel) return;
    const po = yield* client.createPurchaseOrder(boardReorder(board, day));
    board.pending = {
      poNo: po.poNo,
      lineId: po.lines[0]!.id,
      quantity: board.reorderQty,
      receiveOn: addWorkingDays(day, random.int(4, 7)),
    };
  });

  const reorderSundry = Effect.fn("seed.reorderSundry")(function* (
    sundry: (typeof sundryParts)[number],
    day: string,
    rng: Random,
  ) {
    if (sundry.pending || (yield* freeStock(sundry.partId)) > sundry.reorderLevel) return;
    const po = yield* client.createPurchaseOrder({
      type: "sundry",
      supplierCode: sundry.sundry.supplier,
      orderDate: iso(day),
      lines: [
        {
          partId: sundry.partId,
          quantity: sundry.reorderQty,
          price: sundry.sundry.price,
          dueOn: iso(addWorkingDays(day, 4)),
        },
      ],
    });
    sundry.pending = {
      poNo: po.poNo,
      lineId: po.lines[0]!.id,
      quantity: sundry.reorderQty,
      receiveOn: addWorkingDays(day, rng.int(3, 6)),
    };
  });

  /** Issue board to a job from a pallet, dated `when`. */
  const issueBoard = Effect.fn("seed.issueBoard")(function* (
    woNo: number,
    palletId: number,
    quantity: number,
    when: Date,
  ) {
    const [issue] = yield* stamped(when, client.issueMaterial({ woNo, palletId, quantity }), () =>
      sql.and([byPallet(palletId), byReference(`WO ${woNo} material issue`)]),
    );
    yield* sql`UPDATE material_issues SET issued_at = ${when} WHERE id = ${issue!.id}`.pipe(
      Effect.orDie,
    );
  });

  /** Take `quantity` off free pallets, oldest first: issued to a job, or used up. */
  const consume = Effect.fn("seed.consume")(function* (
    partId: number,
    quantity: number,
    when: Date,
    woNo: number | null,
  ) {
    let left = quantity;
    for (const pallet of yield* freePallets(partId)) {
      if (left <= 0) break;
      const take = Math.min(left, pallet.quantity);
      if (woNo === null) {
        yield* stamped(
          when,
          client.adjustStock({
            confirmSharedStock: true,
            partId,
            palletId: pallet.id,
            quantityDelta: -take,
            reasonCode: "USED",
            reasonText: "Used in production",
          }),
          () => byPallet(pallet.id),
        );
      } else {
        yield* issueBoard(woNo, pallet.id, take, when);
      }
      left -= take;
    }
  });

  let consumedMonth = start.slice(0, 7);
  const monthlyConsumption = Effect.fn("seed.monthlyConsumption")(function* (
    day: string,
    rng: Random,
  ) {
    while (consumedMonth < day.slice(0, 7)) {
      const monthEnd = weekdayOnOrBefore(addDays(`${consumedMonth}-28`, 0));
      const factor = SEASON[Number(consumedMonth.slice(5, 7))]!;
      for (const sundry of sundryParts) {
        yield* flushSundries(monthEnd, rng);
        const use = Math.round(sundry.sundry.monthlyUse * factor * rng.between(0.85, 1.15));
        yield* consume(sundry.partId, use, at(monthEnd, 16), null);
        yield* reorderSundry(sundry, monthEnd, rng);
      }
      const next = new Date(`${consumedMonth}-01T00:00:00Z`);
      next.setUTCMonth(next.getUTCMonth() + 1);
      consumedMonth = next.toISOString().slice(0, 7);
    }
  });

  // ---- production --------------------------------------------------------------------

  const planSlots = new Map<string, number>();
  const nextSlot = (machineCode: string, day: string) => {
    const key = `${machineCode}|${day}`;
    const slot = (planSlots.get(key) ?? 0) + 1;
    planSlots.set(key, slot);
    return slot;
  };

  /** Board bought for one job: a sheet part of the blank size, cached per size. */
  const jobBoardParts = new Map<string, number>();
  const jobBoardPart = Effect.fn("seed.jobBoardPart")(function* (spec: SpecInfo) {
    const key = `${spec.board.materialId}:${spec.board.width16ths}x${spec.board.length16ths}`;
    const cached = jobBoardParts.get(key);
    if (cached !== undefined) return cached;
    const part = yield* client.createPart({
      kind: "board",
      materialId: spec.board.materialId,
      deckle16ths: spec.board.width16ths,
      chop16ths: spec.board.length16ths,
      description: `${spec.board.grade} sheet for ${spec.product.name}`,
    });
    jobBoardParts.set(key, part.id);
    return part.id;
  });

  /** The day a job run between `from` and `to` starts (and takes its board). */
  const jobStart = (from: string, to: string) =>
    earlierDay(weekdayOnOrAfter(from), weekdayOnOrBefore(to < from ? from : to));

  /**
   * Book every operation of a job between `from` and `to`, then complete it and book it to
   * stock. Returns the quantity booked to stock (the order quantity plus any overs). A sales
   * order loading alongside others passes its own `rng`, and the stock board `boardIssues`
   * worked out for it in advance (see the replenishment plan below).
   */
  const runJob = Effect.fn("seed.runJob")(function* (
    woNo: number,
    spec: SpecInfo,
    quantity: number,
    from: string,
    to: string,
    options: {
      readonly only?: "first";
      readonly complete: boolean;
      readonly rng?: Random;
      readonly boardIssues?: ReadonlyArray<{
        readonly palletId: number;
        readonly quantity: number;
      }>;
    },
  ) {
    const rng = options.rng ?? random;
    const job = yield* client.getWorksOrder({ woNo });
    const machineOps = job.operations;
    const last = weekdayOnOrBefore(to < from ? from : to);
    let day = jobStart(from, to);
    if (spec.stockBoard && options.boardIssues) {
      for (const issue of options.boardIssues) {
        yield* issueBoard(woNo, issue.palletId, issue!.quantity, at(day, 6.5));
      }
    } else if (spec.stockBoard) {
      const board = boardParts[spec.stockBoard.index]!;
      yield* flushReceipts(day);
      const sheets = Math.ceil((quantity / spec.stockBoard.numberOut) * 1.04);
      yield* consume(board.partId, sheets, at(day, 6.5), woNo);
      yield* reorderBoard(board, day);
    } else if (job.needsBoard && job.boardIssuedQty <= 0) {
      // Mill board delivered for the job: on a pallet, then issued (no booking before).
      const partId = yield* jobBoardPart(spec);
      const sheets = roundUp(quantity * 1.05, 10);
      const pallet = yield* stamped(
        at(day, 6),
        client.adjustStock({
          confirmSharedStock: true,
          partId,
          quantityDelta: sheets,
          reasonText: `Board for job ${woNo}`,
        }),
        (created) => byPallet(created.id),
      );
      yield* stamped(
        at(day, 6.5),
        client.issueMaterial({ woNo, palletId: pallet.id, quantity: sheets }),
        () => sql.and([byPallet(pallet.id), byReference(`WO ${woNo} material issue`)]),
      );
    }
    const ops = options.only === "first" ? machineOps.slice(0, 1) : machineOps;
    for (const [i, op] of ops.entries()) {
      const partial = options.only === "first" && machineOps.length === 1;
      const good = partial ? Math.round(quantity * rng.between(0.4, 0.7)) : quantity;
      const jam = rng.chance(0.1);
      yield* client.bookProduction({
        operationId: op.id,
        goodQty: good,
        scrapQty: Math.round(good * rng.between(0.005, 0.03)),
        // Hand work is booked by the crew on it, costed at the standard rate, without hours.
        ...(op.handWork
          ? { crewSize: rng.int(2, 4) }
          : {
              setupHours: round2((op.setupMinutes / 60) * rng.between(0.8, 1.3)),
              runHours: round2((good / Math.max(1, op.runSpeed)) * rng.between(0.95, 1.3)),
              ...(jam
                ? { downHours: round2(rng.between(0.25, 1.5)), downtimeReasonCode: "MACHINE" }
                : {}),
            }),
        operatorCode: rng.pick(OPERATORS),
        bookedAt: ts(day, 7 + rng.between(0, 8)),
      });
      if (options.only === "first" && !partial) {
        yield* client.completeOperation({ operationId: op.id });
      }
      if (i < ops.length - 1) {
        const next = addWorkingDays(day, 1);
        if (next <= last) day = next;
      }
    }
    if (options.only === "first") return 0;
    const overs = rng.chance(0.15) ? Math.round(quantity * rng.between(0.01, 0.03)) : 0;
    const total = quantity + overs;
    const palletSize = Math.max(spec.palletQty, Math.ceil(total / 8));
    const pallets: Array<{ quantity: number; palletTypeCode: string }> = [];
    for (let left = total; left > 0; left -= palletSize) {
      pallets.push({ quantity: Math.min(palletSize, left), palletTypeCode: "STD" });
    }
    const bookedAt = ts(day, 15 + rng.between(0, 1.5));
    // Usually booking the last operation completed it already; before the stock is booked,
    // completing leaves the order line open for despatch.
    if (options.complete) yield* client.completeWorksOrder({ woNo });
    yield* stamped(
      bookedAt,
      client.bookToStock({ woNo, quantity: total, pallets, receivedAt: bookedAt }),
      () => byReference(`WO ${woNo} %`),
    );
    return total;
  });

  /**
   * A job's machine operations on consecutive working days from `from`. Planned once every
   * order has loaded, in plan order, so each machine's running order is the same every run.
   */
  const planJob = Effect.fn("seed.planJob")(function* (
    woNo: number,
    from: string,
    skipFirst: boolean,
  ) {
    const job = yield* client.getWorksOrder({ woNo });
    const machineOps = job.operations.filter((op) => op.completedAt === null);
    let day = weekdayOnOrAfter(from);
    const planned: Array<{ operationId: number; machineCode: string; plannedOn: string }> = [];
    for (const [i, op] of machineOps.entries()) {
      if (skipFirst && i === 0 && op.bookedQty > 0) {
        // A part-run operation carries on today.
        planned.push({
          operationId: op.id,
          machineCode: op.machineCode,
          plannedOn: weekdayOnOrAfter(today),
        });
        continue;
      }
      planned.push({ operationId: op.id, machineCode: op.machineCode, plannedOn: day });
      day = addWorkingDays(day, 1);
    }
    return planned;
  });

  // ---- sales orders: decided in plan order before any loads -----------------------------

  // Sales orders load concurrently (see ORDER_CONCURRENCY), so everything they share is
  // decided here first, in plan order: each order's random numbers, which order of a spec
  // carries its tooling charges, the bought-in board parts, and the stock board each job
  // takes from which pallet (with the replenishment POs and receipts that keeps up).
  const orderRandoms = plan.map((_, i) => orderRandom(i));
  const decided = plan.map((order, i) => {
    const rng = orderRandoms[i]!;
    return order.lines.map((line) => {
      const firstOrder = !line.spec.ordered;
      line.spec.ordered = true;
      const open = order.fate === "open";
      // Open orders: board bought for the job (cut from stock board otherwise), and work in
      // the last few days.
      const millBoard = open && !line.spec.stockBoard && rng.chance(0.55);
      const runFrom = open
        ? earlierDay(
            laterDay(addWorkingDays(order.orderDate, 1), addWorkingDays(yesterday, -rng.int(0, 4))),
            yesterday,
          )
        : "";
      return {
        firstOrder,
        millBoard,
        runFrom,
        boardIssues: null as Array<{ palletRef: string; quantity: number }> | null,
      };
    });
  });
  // A bought-in board part takes its name from the first spec (in plan order) that uses it.
  const boardPartSpecs = new Map<string, SpecInfo>();
  for (const [i, order] of plan.entries()) {
    if (order.fate === "cancelled") continue;
    for (const [k, line] of order.lines.entries()) {
      const { board } = line.spec;
      const key = `${board.materialId}:${board.width16ths}x${board.length16ths}`;
      if (line.spec.stockBoard || boardPartSpecs.has(key)) continue;
      if (order.fate === "shipped" || order.state !== "open" || decided[i]![k]!.millBoard) {
        boardPartSpecs.set(key, line.spec);
      }
    }
  }
  yield* Effect.forEach(boardPartSpecs.values(), jobBoardPart, {
    concurrency: ORDER_CONCURRENCY,
    discard: true,
  });

  // Stock board, run through the year in memory: each job's sheets off the oldest pallets,
  // a reorder when free stock falls to the reorder level, received a few days later.
  const stockRandom = makeRandom(20_261_212);
  type StockStep =
    | { readonly kind: "order"; readonly board: number; readonly day: string }
    | {
        readonly kind: "receive";
        readonly board: number;
        readonly order: number;
        readonly receiveOn: string;
        readonly quantity: number;
        readonly adviceNo: number;
        readonly pallets: ReadonlyArray<{ readonly ref: string; readonly quantity: number }>;
      };
  const stockSteps: Array<StockStep> = [];
  const boardYear = boardParts.map((board, index) => ({
    pallets: [{ ref: `opening ${index}`, quantity: openingQty(board) }],
    pending: null as {
      order: number;
      orderedOn: string;
      quantity: number;
      receiveOn: string;
    } | null,
  }));
  const yearReceive = (index: number) => {
    const state = boardYear[index]!;
    const pending = state.pending!;
    const partial = pending.quantity >= 1000 && stockRandom.chance(0.12);
    const quantity = partial ? roundUp(pending.quantity * 0.7, 50) : pending.quantity;
    // Board is received by the sheet: one lot a receipt, traced by its PO.
    const pallets: Array<{ ref: string; quantity: number }> = [
      { ref: `receipt ${stockSteps.length} 0`, quantity },
    ];
    stockSteps.push({
      kind: "receive",
      board: index,
      order: pending.order,
      receiveOn: pending.receiveOn,
      quantity,
      adviceNo: stockRandom.int(100000, 999999),
      pallets,
    });
    state.pallets.push(...pallets.map((p) => ({ ...p })));
    state.pending = partial
      ? {
          ...pending,
          quantity: pending.quantity - quantity,
          receiveOn: addWorkingDays(pending.receiveOn, stockRandom.int(2, 4)),
        }
      : null;
  };
  const yearFlush = (day: string) => {
    for (const [index, state] of boardYear.entries()) {
      while (state.pending && state.pending.receiveOn <= day && state.pending.receiveOn < today) {
        yearReceive(index);
      }
    }
  };
  // A job is never run short of board: with too few sheets on the floor for it, the reorder on
  // its way (or one placed now) comes in the working day before.
  const yearExpedite = (index: number, day: string, sheets: number) => {
    const state = boardYear[index]!;
    while (state.pallets.reduce((sum, p) => sum + p.quantity, 0) < sheets) {
      if (!state.pending) {
        stockSteps.push({ kind: "order", board: index, day });
        state.pending = {
          order: stockSteps.length - 1,
          orderedOn: day,
          quantity: boardParts[index]!.reorderQty,
          receiveOn: day,
        };
      }
      const { orderedOn, receiveOn } = state.pending;
      const inTime = laterDay(orderedOn, addWorkingDays(day, -1));
      state.pending = { ...state.pending, receiveOn: earlierDay(receiveOn, inTime) };
      yearReceive(index);
    }
  };
  for (const [i, order] of plan.entries()) {
    yearFlush(order.orderDate);
    if (order.fate === "cancelled" || (order.fate === "open" && order.state === "open")) continue;
    for (const [k, line] of order.lines.entries()) {
      const stock = line.spec.stockBoard;
      if (!stock) continue;
      const day =
        order.fate === "shipped"
          ? jobStart(addWorkingDays(order.orderDate, 2), addWorkingDays(order.shipDate, -1))
          : jobStart(decided[i]![k]!.runFrom, yesterday);
      yearFlush(day);
      const state = boardYear[stock.index]!;
      const issues: Array<{ palletRef: string; quantity: number }> = [];
      let left = Math.ceil((line.quantity / stock.numberOut) * 1.04);
      yearExpedite(stock.index, day, left);
      for (const pallet of state.pallets) {
        if (left <= 0) break;
        const take = Math.min(left, pallet.quantity);
        if (take <= 0) continue;
        issues.push({ palletRef: pallet.ref, quantity: take });
        pallet.quantity -= take;
        left -= take;
      }
      decided[i]![k]!.boardIssues = issues;
      const board = boardParts[stock.index]!;
      const free = state.pallets.reduce((sum, p) => sum + p.quantity, 0);
      if (!state.pending && free <= board.reorderLevel) {
        stockSteps.push({ kind: "order", board: stock.index, day });
        state.pending = {
          order: stockSteps.length - 1,
          orderedOn: day,
          quantity: board.reorderQty,
          receiveOn: addWorkingDays(day, stockRandom.int(4, 7)),
        };
      }
    }
  }
  yearFlush(yesterday);

  // The year's stock board POs and receipts go in before the orders that use them.
  const boardOrders = new Map<number, { poNo: number; lineId: number }>();
  const takeStep = Effect.fn("seed.takeStep")(function* (n: number) {
    const step = stockSteps[n]!;
    const board = boardParts[step.board]!;
    if (step.kind === "order") {
      const po = yield* client.createPurchaseOrder(boardReorder(board, step.day));
      boardOrders.set(n, { poNo: po.poNo, lineId: po.lines[0]!.id });
      return;
    }
    const po = boardOrders.get(step.order)!;
    yield* stamped(
      at(step.receiveOn, 9.5),
      client.receiveGoods({
        poNo: po.poNo,
        receivedOn: iso(step.receiveOn),
        supplierAdviceNo: `ADV-${step.adviceNo}`,
        lines: [
          {
            poLineId: po.lineId,
            quantity: step.quantity,
          },
        ],
      }),
      () => byReference(`% / PO ${po.poNo}`),
    );
    const received = yield* sql`
      SELECT id, quantity::float8 AS quantity FROM pallets
      WHERE part_id = ${board.partId} ORDER BY id DESC LIMIT ${step.pallets.length}
    `.pipe(Effect.flatMap(decodePallets), Effect.orDie);
    for (const [k, pallet] of [...received].reverse().entries()) {
      boardPallets.set(step.pallets[k]!.ref, pallet.id);
    }
  });
  // Each board's steps in order; the boards alongside each other.
  yield* Effect.forEach(
    boardParts.keys(),
    (index) =>
      Effect.forEach(
        [...stockSteps.keys()].filter((n) => stockSteps[n]!.board === index),
        takeStep,
        { discard: true },
      ),
    { concurrency: ORDER_CONCURRENCY, discard: true },
  );
  for (const [index, board] of boardParts.entries()) {
    const pending = boardYear[index]!.pending;
    board.pending = pending && {
      ...boardOrders.get(pending.order)!,
      quantity: pending.quantity,
      receiveOn: pending.receiveOn,
    };
  }

  // ---- sales orders ------------------------------------------------------------------

  yield* Effect.log("Sales orders, production, shipments and invoices");
  // Up to ORDER_CONCURRENCY orders load at once. Orders for the same spec despatch in plan
  // order, since a despatch can take the spec's free stock when its job's stock falls short.
  const lanes = yield* Semaphore.make(ORDER_CONCURRENCY);
  const loaded = yield* Effect.forEach(plan, () => Deferred.make<void>());
  const lastOfSpec = new Map<string, number>();
  const waitsFor = plan.map((order, i) => {
    const earlier = new Set<number>();
    for (const line of order.lines) {
      const j = lastOfSpec.get(line.spec.specNo);
      if (j !== undefined) earlier.add(j);
      lastOfSpec.set(line.spec.specNo, i);
    }
    return [...earlier];
  });
  const jobPlans: Array<{
    readonly order: number;
    readonly line: number;
    readonly operations: ReadonlyArray<{
      readonly operationId: number;
      readonly machineCode: string;
      readonly plannedOn: string;
    }>;
  }> = [];
  let processed = 0;

  const loadOrder = Effect.fn("seed.loadOrder")(function* (order: PlannedOrder, index: number) {
    const rng = orderRandoms[index]!;
    const lineDecisions = decided[index]!;
    const boardIssues = (k: number) =>
      lineDecisions[k]!.boardIssues?.map((issue) => ({
        palletId: boardPallets.get(issue.palletRef)!,
        quantity: issue!.quantity,
      }));
    let orderNo: number | undefined;
    let deliveryAddressId: number | null = null;
    const placed: Array<{ spec: SpecInfo; quantity: number; lineId: number; woNo: number }> = [];
    const charges: Array<{ description: string; value: number }> = [];
    for (const [k, line] of order.lines.entries()) {
      const created = yield* client.createOrderFromSpec({
        specNo: line.spec.specNo,
        quantity: line.quantity,
        dueOn: iso(order.dueOn),
        customerPo: order.customerPo,
        ...(orderNo === undefined ? { orderDate: iso(order.orderDate) } : { orderNo }),
      });
      orderNo = created.order.orderNo;
      deliveryAddressId = created.order.deliveryAddressId;
      placed.push({
        spec: line.spec,
        quantity: line.quantity,
        lineId: created.line.id,
        woNo: created.line.worksOrderNo!,
      });
      if (lineDecisions[k]!.firstOrder) {
        if (line.spec.dieCut) {
          charges.push({
            description: `Cutting die ${line.spec.dieRef}`,
            value: rng.int(35, 95) * 10,
          });
        }
        if (line.spec.colours > 0) {
          charges.push({
            description: "Print plates",
            value: line.spec.colours * 140 + rng.int(0, 8) * 10,
          });
        }
      }
    }
    if (rng.chance(0.1) && order.customer.delivery === "CARRIER") {
      charges.push({
        description: `Freight, zone ${order.customer.zone.slice(1)}`,
        value: rng.int(9, 30) * 5,
      });
    }
    if (charges.length > 0) yield* client.setOrderCharges({ orderNo: orderNo!, charges });

    if (order.fate === "cancelled") {
      for (const line of placed) yield* client.cancelOrderLine({ lineId: line.lineId });
      return;
    }

    // Goods for a named delivery address sometimes ship on a blind note (no RL name on it).
    const blind = deliveryAddressId !== null && rng.chance(0.35);
    // Before the first despatch, wait for earlier orders of the same specs to finish, giving
    // up this order's place meanwhile.
    let waited = false;
    const afterEarlierOrders = Effect.suspend(() => {
      if (waited || waitsFor[index]!.length === 0) return Effect.void;
      waited = true;
      return lanes
        .release(1)
        .pipe(
          Effect.andThen(
            Effect.forEach(waitsFor[index]!, (j) => Deferred.await(loaded[j]!), { discard: true }),
          ),
          Effect.ensuring(lanes.take(1)),
        );
    });
    const despatch = (
      day: string,
      lines: ReadonlyArray<{ lineId: number; quantity: number; completeLine?: boolean }>,
    ) =>
      Effect.andThen(
        afterEarlierOrders,
        stamped(
          at(day, 13.5),
          client.createDespatch({
            customerCode: order.customer.code,
            ...(deliveryAddressId === null ? {} : { deliveryAddressId }),
            ...(blind ? { blind: true } : {}),
            despatchDate: iso(day),
            haulier:
              order.customer.delivery === "PICKUP"
                ? "Customer pickup"
                : order.customer.delivery === "OWN"
                  ? HAULIERS[0]!
                  : rng.pick(HAULIERS.slice(1)),
            lines: lines.map((l) => ({
              salesOrderLineId: l.lineId,
              quantity: l.quantity,
              ...(l.completeLine ? { completeLine: true } : {}),
            })),
          }),
          (note) => byReference(`BOL ${note.despatchNo}`),
        ),
      );

    if (order.fate === "shipped") {
      const productionEnd = addWorkingDays(order.shipDate, -1);
      const made = new Map<number, number>();
      for (const [k, line] of placed.entries()) {
        yield* client.markJobSheetPrinted({ woNo: line.woNo });
        const total = yield* runJob(
          line.woNo,
          line.spec,
          line.quantity,
          addWorkingDays(order.orderDate, 2),
          productionEnd,
          {
            complete: true,
            rng,
            ...(line.spec.stockBoard ? { boardIssues: boardIssues(k)! } : {}),
          },
        );
        made.set(line.lineId, total);
      }
      if (order.split) {
        const first = placed.map((l) => ({
          lineId: l.lineId,
          quantity: Math.round(l.quantity * order.split!.fraction),
        }));
        yield* despatch(order.shipDate, first);
        if (order.split.secondDate < today) {
          yield* despatch(
            order.split.secondDate,
            placed.map((l, i) => ({ lineId: l.lineId, quantity: l.quantity - first[i]!.quantity })),
          );
        }
      } else {
        // Within the over/under allowance (10%): the overs made usually ship too, and now
        // and then a load goes a little short and closes the line.
        yield* despatch(
          order.shipDate,
          placed.map((l) => {
            const total = made.get(l.lineId) ?? l.quantity;
            if (total > l.quantity && rng.chance(0.6)) {
              return { lineId: l.lineId, quantity: total };
            }
            if (rng.chance(0.06)) {
              const short = Math.round(l.quantity * rng.between(0.93, 0.98));
              return { lineId: l.lineId, quantity: short, completeLine: true };
            }
            return { lineId: l.lineId, quantity: l.quantity };
          }),
        );
      }
    } else {
      // Open: a job not started, part-run, or finished and waiting to ship.
      for (const [k, line] of placed.entries()) {
        const { millBoard, runFrom } = lineDecisions[k]!;
        const printed = order.state !== "open" || rng.chance(0.6);
        if (printed) yield* client.markJobSheetPrinted({ woNo: line.woNo });
        if (millBoard) {
          const partId = yield* jobBoardPart(line.spec);
          const sheets = roundUp(line.quantity * 1.05, 10);
          const ordered = weekdayOnOrAfter(addDays(order.orderDate, 1));
          const po = yield* client.createPurchaseOrder({
            type: "board",
            supplierCode: line.spec.board.supplierCode,
            orderDate: iso(earlierDay(ordered, today)),
            notes: `Board for job ${line.woNo}`,
            lines: [
              {
                partId,
                quantity: sheets,
                price: line.spec.board.pricePerMsf,
                dueOn: iso(addWorkingDays(order.orderDate, 4)),
                worksOrderNo: line.woNo,
              },
            ],
          });
          const receivedOn = addWorkingDays(order.orderDate, 3);
          if (order.state !== "open" && receivedOn <= yesterday) {
            yield* stamped(
              at(receivedOn, 10),
              client.receiveGoods({
                poNo: po.poNo,
                receivedOn: iso(receivedOn),
                supplierAdviceNo: `ADV-${rng.int(100000, 999999)}`,
                lines: [{ poLineId: po.lines[0]!.id, quantity: sheets }],
              }),
              () => byReference(`% / PO ${po.poNo}`),
            );
            const pallets = yield* sql`
              SELECT id, quantity::float8 AS quantity FROM pallets
              WHERE part_id = ${partId} AND works_order_no = ${line.woNo} AND quantity > 0
            `.pipe(Effect.flatMap(decodePallets), Effect.orDie);
            for (const pallet of pallets) {
              yield* issueBoard(line.woNo, pallet.id, pallet.quantity, at(receivedOn, 14));
            }
          }
        }
        const stockIssues = line.spec.stockBoard ? { boardIssues: boardIssues(k)! } : {};
        if (order.state === "complete") {
          yield* runJob(line.woNo, line.spec, line.quantity, runFrom, yesterday, {
            complete: true,
            rng,
            ...stockIssues,
          });
        } else if (order.state === "in_progress") {
          yield* runJob(line.woNo, line.spec, line.quantity, runFrom, yesterday, {
            only: "first",
            complete: false,
            rng,
            ...stockIssues,
          });
          jobPlans.push({
            order: index,
            line: k,
            operations: yield* planJob(line.woNo, addWorkingDays(today, rng.int(0, 2)), true),
          });
        } else {
          const latest = addWorkingDays(order.dueOn, -2);
          const earliest = weekdayOnOrAfter(today);
          const span = Math.max(0, Math.min(9, daysBetween(earliest, latest)));
          jobPlans.push({
            order: index,
            line: k,
            operations: yield* planJob(line.woNo, addDays(earliest, rng.int(0, span)), false),
          });
        }
      }
      if (order.state === "complete" && order.dueOn < today && rng.chance(0.3)) {
        yield* despatch(
          yesterday,
          placed.map((l) => ({ lineId: l.lineId, quantity: Math.round(l.quantity * 0.6) })),
        );
      }
    }
  });

  // Sundries are used up month by month on their own, alongside the orders.
  const sundryRandom = makeRandom(20_261_213);
  yield* Effect.all(
    [
      monthlyConsumption(addDays(today, 1), sundryRandom).pipe(
        Effect.andThen(flushSundries(yesterday, sundryRandom)),
      ),
      Effect.forEach(
        plan,
        (order, index) =>
          Effect.gen(function* () {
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
  jobPlans.sort((a, b) => a.order - b.order || a.line - b.line);
  const byMachine = new Map<
    string,
    Array<{ operationId: number; plannedOn: string; sequenceOnDay: number }>
  >();
  for (const job of jobPlans) {
    for (const op of job.operations) {
      const calls = byMachine.get(op.machineCode) ?? [];
      calls.push({
        operationId: op.operationId,
        plannedOn: op.plannedOn,
        sequenceOnDay: nextSlot(op.machineCode, op.plannedOn),
      });
      byMachine.set(op.machineCode, calls);
    }
  }
  yield* Effect.forEach(
    byMachine.values(),
    (calls) =>
      Effect.forEach(
        calls,
        (call) =>
          client.planOperation({
            operationId: call.operationId,
            plannedOn: iso(call.plannedOn),
            sequenceOnDay: call.sequenceOnDay,
            pushLater: false,
          }),
        { discard: true },
      ),
    { concurrency: ORDER_CONCURRENCY, discard: true },
  );

  // A short week in stores: a few items end below their minimum, with a reorder raised.
  const shortItems = [
    {
      partId: boardParts[1]!.partId,
      minStock: boardParts[1]!.minStock,
      reorder: reorderBoard(boardParts[1]!, yesterday),
    },
    {
      partId: boardParts[4]!.partId,
      minStock: boardParts[4]!.minStock,
      reorder: reorderBoard(boardParts[4]!, yesterday),
    },
    {
      partId: sundryParts[0]!.partId,
      minStock: sundryParts[0]!.sundry.minStock,
      reorder: reorderSundry(sundryParts[0]!, yesterday, random),
    },
    {
      partId: sundryParts[4]!.partId,
      minStock: sundryParts[4]!.sundry.minStock,
      reorder: reorderSundry(sundryParts[4]!, yesterday, random),
    },
  ];
  for (const item of shortItems) {
    const onHand = yield* freeStock(item.partId);
    const target = Math.floor(item.minStock * 0.6);
    if (onHand > target) yield* consume(item.partId, onHand - target, at(yesterday, 16), null);
    yield* item.reorder;
  }

  // ---- call-offs, outwork, bought-in, POs, status links, proofs of delivery -------------

  const features: FeatureContext = {
    random,
    today,
    yesterday,
    specs,
    runJob: (woNo, spec, quantity, from, to, options) =>
      runJob(woNo, spec, quantity, from, to, options).pipe(Effect.orDie),
    stamped,
    increaseId: increase.id,
  };
  yield* seedOrderFeatures(features).pipe(Effect.orDie);

  // ---- invoices: print and post, credit notes, manual invoices --------------------------

  yield* Effect.log("Invoice issue and posting runs, credit notes, manual invoices");
  const codes = sql.in(customers.map((c) => c.code));
  const advanceInvoices = Effect.fn("seed.advanceInvoices")(function* () {
    const waiting = yield* sql`
      SELECT invoice_no AS "invoiceNo", invoice_date::text AS "invoiceDate" FROM invoices
      WHERE customer_code IN ${codes} AND status = 'pending'
      ORDER BY invoice_no
    `.pipe(Effect.flatMap(decodeInvoices), Effect.orDie);
    const toIssue = waiting.filter((i) => i.invoiceDate <= addDays(today, -3));
    for (let i = 0; i < toIssue.length; i += 100) {
      const batch = toIssue.slice(i, i + 100).map((inv) => inv.invoiceNo);
      yield* client.issueInvoices({ invoiceNos: batch });
    }
    const byMonth = new Map<string, Array<number>>();
    for (const inv of toIssue.filter((i) => i.invoiceDate <= addDays(today, -12))) {
      const month = inv.invoiceDate.slice(0, 7);
      byMonth.set(month, [...(byMonth.get(month) ?? []), inv.invoiceNo]);
    }
    for (const [month, invoiceNos] of byMonth) {
      for (let i = 0; i < invoiceNos.length; i += 100) {
        yield* client.markInvoicesPosted({
          invoiceNos: invoiceNos.slice(i, i + 100),
          postingRef: `GL-${month}`,
        });
      }
    }
  });
  yield* advanceInvoices();

  // Invoice numbers depend on which orders loaded first, so pick by date and account.
  const posted = yield* sql`
    SELECT invoice_no AS "invoiceNo", invoice_date::text AS "invoiceDate" FROM invoices
    WHERE customer_code IN ${codes} AND status = 'posted' AND type = 'invoice'
    ORDER BY invoice_date, customer_code, goods_total, invoice_no
  `.pipe(Effect.flatMap(decodeInvoices), Effect.orDie);
  const creditReasons = [
    "Damaged in transit: two pallets crushed",
    "Print registration out on part of the run",
    "Short shipped against the delivery note",
    "Wrong board grade on part of the order",
    "Price correction: quoted price not applied",
    "Boxes failed the customer's compression test",
  ];
  for (const [i, reason] of creditReasons.entries()) {
    // Four credits spread over the year (posted by now), two on recent invoices: one
    // printed, one still awaiting print.
    const recent = i >= 4;
    const invoice = recent
      ? posted[posted.length - (creditReasons.length - i)]
      : posted[Math.floor(((i + 0.5) / 4) * (posted.length - 2))];
    if (!invoice) continue;
    const detail = yield* client.getInvoice({ invoiceNo: invoice.invoiceNo });
    const line = detail.lines.find((l) => l.quantity > 0)!;
    const creditOn =
      i === 4
        ? addDays(today, -5)
        : i === 5
          ? yesterday
          : earlierDay(addDays(invoice.invoiceDate, random.int(4, 20)), yesterday);
    yield* client.createCreditNote({
      invoiceNo: invoice.invoiceNo,
      narrative: reason,
      // A weekend steps back a day or two, never to before the invoice.
      creditDate: iso(laterDay(weekdayOnOrBefore(creditOn), invoice.invoiceDate)),
      goodsBack: i % 3 === 0 ? "restocked" : i % 3 === 1 ? "scrapped" : "not_returned",
      lines: [
        {
          invoiceLineId: line.id,
          quantity: Math.max(1, Math.round(line.quantity * random.between(0.05, 0.25))),
        },
      ],
    });
  }

  const manual = [
    {
      code: "ZZNORTHWD",
      daysAgo: 200,
      description: "Storage of finished goods, 6 weeks",
      quantity: 12,
      price: 18,
    },
    { code: "ZZGRANITE", daysAgo: 95, description: "Rush setup charge", quantity: 1, price: 275 },
    {
      code: "ZZMAPLERG",
      daysAgo: 20,
      description: "Replacement cutting die",
      quantity: 1,
      price: 640,
    },
    { code: "ZZSUNFLD", daysAgo: 2, description: "Pallet deposit", quantity: 40, price: 12.5 },
  ];
  for (const m of manual) {
    yield* client.createManualInvoice({
      customerCode: m.code,
      invoiceDate: iso(weekdayOnOrBefore(addDays(today, -m.daysAgo))),
      narrative: m.description,
      lines: [{ description: m.description, quantity: m.quantity, price: m.price }],
    });
  }
  const mistake = yield* client.createManualInvoice({
    customerCode: "ZZCOPPERK",
    invoiceDate: iso(yesterday),
    narrative: "Tooling charge",
    lines: [{ description: "Print plates", quantity: 1, price: 380 }],
  });
  yield* client.voidInvoice({
    invoiceNo: mistake.invoiceNo,
    reason: "Raised against the wrong account",
  });
  yield* advanceInvoices();

  // ---- account status changes that came after the history ----------------------------

  for (const customer of customers) {
    if (!customer.finalCreditStatus && !customer.inactive) continue;
    yield* client.updateCustomer({
      code: account(customer.code),
      ...(customer.finalCreditStatus ? { creditStatus: customer.finalCreditStatus } : {}),
      ...(customer.inactive
        ? {
            inactive: true,
            lapsedReasonCode: customer.finalCreditStatus ? "CLOSED" : "MOVED",
          }
        : {}),
    });
  }

  // ---- crew -------------------------------------------------------------------------

  yield* Effect.log("Machine crews for this week and next");
  const thisMonday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  for (const weekOf of [thisMonday, addDays(thisMonday, 7)]) {
    for (const [machineCode, operatorCodes] of machineCrews) {
      yield* client.setMachineCrew({ weekOf: iso(weekOf), machineCode, operatorCodes });
    }
  }

  // ---- quoting ------------------------------------------------------------------------

  yield* Effect.log("Board price books and quotes");
  yield* loadQuotingSeed;
  yield* seedLateFeatures(features).pipe(Effect.orDie);

  // ---- what the staff screens will read ----------------------------------------------

  const seeded = new Set(customers.map((c) => c.code));
  const mine = <A extends { readonly customerCode: string | null }>(rows: ReadonlyArray<A>) =>
    rows.filter((row) => row.customerCode !== null && seeded.has(row.customerCode));
  const openOrders = mine(yield* client.listSalesOrders({ status: "open", limit: 500 }));
  const toIssue = mine(yield* client.listInvoices({ status: "pending", limit: 500 }));
  const recentInvoices = mine(
    yield* client.listInvoices({ from: iso(addDays(today, -30)), to: iso(today), limit: 500 }),
  );
  const outstandingJobs = mine(
    yield* client.listWorksOrders({ outstandingOnly: true, limit: 500 }),
  );
  const schedule = yield* client.machineSchedule({
    from: iso(today),
    to: iso(addDays(today, 14)),
  });
  const scheduled = mine(schedule.operations);
  yield* Effect.log(
    `Service check: listSalesOrders(open) ${openOrders.length}, ` +
      `listInvoices(pending) ${toIssue.length}, ` +
      `listInvoices(last 30 days) ${recentInvoices.length}, ` +
      `listWorksOrders(outstanding) ${outstandingJobs.length}, ` +
      `machineSchedule(next 14 days) ${scheduled.length} operations on ` +
      `${new Set(scheduled.map((op) => op.machineCode)).size} machines`,
  );
});
