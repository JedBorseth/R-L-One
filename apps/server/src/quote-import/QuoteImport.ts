import { CurrentUser, isCustomerItemPrefix, type SpecDesignPatch } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { RouteOps } from "../estimating/RouteOps.ts";
import { SpecRepo } from "../specs/SpecRepo.ts";

/**
 * Loads items read from RL Packaging's old quote letters and dockets (tools/quote-import,
 * docs/quote-import.md) as AI-converted items: each one waits for a person to check it
 * before it can be approved or ordered. An item number already in RL One is never touched.
 */

export const IMPORT_USER = {
  id: "quote-import",
  name: "Quote letter import",
  email: "quote-import@rlpackaging.ca",
} as const;

// ---------------------------------------------------------------------------------------
// The records prepare.py writes (records.jsonl), one item each.

const NullableString = Schema.NullOr(Schema.String);

export const PreparedBreak = Schema.Struct({
  quantity: Schema.Int,
  price: Schema.NullOr(Schema.Number),
  currency: Schema.String,
});

export const PreparedPrice = Schema.Struct({
  priced_on: Schema.String,
  quantity: Schema.Int,
  price: Schema.Number,
  currency: Schema.String,
  increase_pct: Schema.NullOr(Schema.Number),
});

export const PreparedItem = Schema.Struct({
  item_no: Schema.String,
  confidence: Schema.Literals(["high", "medium", "low"]),
  customer_folder: Schema.String,
  customer_name: Schema.String,
  customer_code: NullableString,
  item_folder: Schema.String,
  source_file: Schema.String,
  /** The quote letter its prices came from, when `source_file` is the docket. */
  letter_file: Schema.optionalKey(NullableString),
  description: Schema.String,
  customer_ref: Schema.String,
  docket_type: NullableString,
  box_type: NullableString,
  style_no: Schema.NullOr(Schema.Int),
  ect: NullableString,
  flute: NullableString,
  colour: NullableString,
  size: Schema.Array(Schema.Number),
  die_ref: NullableString,
  plate_ref: NullableString,
  cad_ref: NullableString,
  print_colours: NullableString,
  stock_sheet_no: NullableString,
  partition_layout: NullableString,
  quote_no: NullableString,
  quote_date: NullableString,
  price_unit: Schema.String,
  breaks: Schema.Array(PreparedBreak),
  history: Schema.Array(PreparedPrice),
  attn: Schema.Array(Schema.String),
  letter_notes: Schema.Array(Schema.String),
  docket_comments: Schema.Array(Schema.String),
  problems: Schema.Array(Schema.String),
});
export type PreparedItem = typeof PreparedItem.Type;

// ---------------------------------------------------------------------------------------
// Mapping what the files say onto RL One's lists

/** Box words on the dockets and letters, to style numbers (FEFCO, as RL One keeps them). */
const STYLE_WORDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b5\s?PW\b|five panel/i, "409"],
  [/\bFOL\b|full overlap/i, "203"],
  [/\bHSC\b|half slotted/i, "200"],
  [/\bRSC\b|regular slotted/i, "201"],
  [/\bsleeve\b|\btube\b/i, "503"],
  [/partition|\bcell\b|divider/i, "933"],
  [/\bpads?\b|\bsheets?\b|slip ?sheet/i, "901"],
  [/die ?cut|\bD\/?C\b|\bdie\b/i, "101"],
];

/** A flute as the files write it, to the flute code styles are kept under. */
const STYLE_FLUTE: Readonly<Record<string, string>> = {
  B: "B",
  C: "C",
  E: "E",
  F: "F",
  BC: "D",
  DW: "D",
  CC: "G",
};

export const styleNoOf = (item: PreparedItem): string | null => {
  if (item.style_no !== null && item.style_no > 0) return String(item.style_no);
  const text = [item.box_type, item.docket_type, item.description].filter(Boolean).join(" ");
  for (const [pattern, styleNo] of STYLE_WORDS) if (pattern.test(text)) return styleNo;
  return null;
};

/** Grades to try in RL One's materials, most specific first: "ECT 32 C Kraft", "ECT 32 C". */
export const gradeCandidates = (item: PreparedItem): ReadonlyArray<string> => {
  const ect = (item.ect ?? "").replace(/\D/g, "");
  if (!ect) return [];
  const raw = item.flute ?? "";
  // Board that is not corrugated is kept by its thickness in points.
  if (/chip/i.test(raw)) return [`${ect}pt Chipboard`];
  if (/p2s|milk/i.test(raw)) return [`${ect}pt P2S Milk Board`];
  if (/n\/?f|n-flute/i.test(raw)) return [`${ect}pt N-Flute`];
  const flute = raw.toUpperCase().replace("DW", "BC").trim();
  const base = flute ? `ECT ${ect} ${flute}` : `ECT ${ect}`;
  const colour = (item.colour ?? "").trim();
  return colour ? [`${base} ${colour}`, base] : [base];
};

/** Sixteenths of an inch, as RL One keeps sizes. */
const sixteenths = (inches: number | undefined) =>
  inches === undefined || !Number.isFinite(inches) || inches <= 0 ? 0 : Math.round(inches * 16);

const normalName = (name: string) =>
  name
    .toLowerCase()
    .replace(/\b(inc|ltd|limited|corp|corporation|co|company|llc)\b\.?/g, "")
    .replace(/[^a-z0-9]/g, "");

/** The letters an item number starts with: ZZW for ZZW157. */
export const itemLetters = (itemNo: string) => /^[A-Z]+/.exec(itemNo)?.[0] ?? "";

/** What a person checking the item needs that has no field of its own, for its AI notes. */
export const aiNotes = (item: PreparedItem, unmatched: ReadonlyArray<string>): string => {
  const lines: Array<string> = [];
  if (item.letter_file)
    lines.push(
      "Read from two files: size, board and description from the docket, prices from the " +
        `quote letter (${item.letter_file.split("/").at(-1)})`,
    );
  if (item.quote_no || item.quote_date)
    lines.push(`Quote letter ${item.quote_no ?? ""} dated ${item.quote_date ?? "?"}`.trim());
  lines.push(`Folder: ${item.customer_folder} / ${item.item_folder}`);
  if (item.cad_ref) lines.push(`CAD #: ${item.cad_ref}`);
  if (item.stock_sheet_no) lines.push(`Stock sheet (old number): ${item.stock_sheet_no}`);
  if (item.partition_layout) lines.push(`Cell layout: ${item.partition_layout}`);
  if (item.print_colours) lines.push(`Print colours: ${item.print_colours}`);
  if (item.attn.length > 0) lines.push(`Attn: ${item.attn.join(", ")}`);
  for (const c of item.docket_comments) lines.push(`Docket: ${c}`);
  for (const u of unmatched) lines.push(`Not matched: ${u}`);
  for (const p of item.problems) lines.push(`Check: ${p}`);
  const text = lines.join("\n");
  return text.length > 4000 ? `${text.slice(0, 3990)}\n…` : text;
};

// ---------------------------------------------------------------------------------------
// The run

export type Outcome =
  | "created"
  | "exists"
  | "no customer"
  | "letters belong to another customer"
  | "failed";

export interface ItemResult {
  readonly itemNo: string;
  readonly folder: string;
  readonly outcome: Outcome;
  readonly customerCode: string | null;
  readonly detail: string;
}

export interface QuoteImportReport {
  readonly dryRun: boolean;
  readonly results: ReadonlyArray<ItemResult>;
  readonly unmatchedFolders: ReadonlyArray<{ readonly folder: string; readonly items: number }>;
}

/** The run was rolled back on purpose (`dryRun`). */
class DryRun extends Data.TaggedError("DryRun")<{ readonly report: QuoteImportReport }> {}

interface Customer {
  readonly code: string;
  readonly name: string;
  readonly itemPrefix: string | null;
}

const CustomerRow = Schema.Struct({
  code: Schema.String,
  name: Schema.String,
  itemPrefix: Schema.NullOr(Schema.String),
});
const IdRow = Schema.Struct({ id: Schema.Int });
const GradeRow = Schema.Struct({ grade: Schema.String, supplierMaterialId: Schema.Int });
const StyleRow = Schema.Struct({
  id: Schema.Int,
  styleNo: Schema.String,
  fluteCode: Schema.String,
});
const decode = <S extends Schema.Top>(schema: S) =>
  Schema.decodeUnknownEffect(Schema.Array(schema));

export class QuoteImport extends Context.Service<
  QuoteImport,
  {
    /**
     * Loads `items`; `matches` names the customer for a folder by hand (folder name to
     * account code), ahead of every rule. With `dryRun` everything is rolled back.
     */
    readonly run: (input: {
      readonly items: ReadonlyArray<PreparedItem>;
      readonly matches: ReadonlyMap<string, string>;
      readonly dryRun: boolean;
    }) => Effect.Effect<QuoteImportReport, never, CurrentUser>;
  }
>()("rl-one/QuoteImport") {
  static readonly layer = Layer.effect(
    QuoteImport,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const specs = yield* SpecRepo;

      const loadCustomers = sql`
        SELECT code, name, item_prefix AS "itemPrefix" FROM customers
      `.pipe(Effect.flatMap(decode(CustomerRow)), Effect.orDie);

      const loadGrades = sql`
        SELECT DISTINCT ON (m.grade) m.grade, sm.id AS "supplierMaterialId"
        FROM materials m
        JOIN supplier_materials sm ON sm.material_id = m.id
        ORDER BY m.grade,
                 (SELECT count(*) FROM spec_versions v WHERE v.supplier_material_id = sm.id) DESC,
                 sm.id
      `.pipe(Effect.flatMap(decode(GradeRow)), Effect.orDie);

      const loadStyles = sql`
        SELECT id, ltrim(style_no, '0') AS "styleNo", coalesce(flute_code, '') AS "fluteCode"
        FROM styles
      `.pipe(Effect.flatMap(decode(StyleRow)), Effect.orDie);

      const taken = (itemNo: string) =>
        sql`
          SELECT 1 AS id FROM specs WHERE item_no = ${itemNo}
          UNION ALL SELECT 1 FROM quotes WHERE item_no = ${itemNo} OR reference = ${itemNo}
          LIMIT 1
        `.pipe(
          Effect.flatMap(decode(IdRow)),
          Effect.map((rows) => rows.length > 0),
          Effect.orDie,
        );

      const run = Effect.fn("QuoteImport.run")(function* (input: {
        readonly items: ReadonlyArray<PreparedItem>;
        readonly matches: ReadonlyMap<string, string>;
        readonly dryRun: boolean;
      }) {
        const load = Effect.gen(function* () {
          const user = yield* CurrentUser;
          yield* sql`
            INSERT INTO auth_user (id, name, email, email_verified)
            VALUES (${user.id}, ${user.name}, ${user.email}, false)
            ON CONFLICT (id) DO NOTHING
          `.pipe(Effect.orDie);
          const customers = yield* loadCustomers;
          const byCode = new Map(customers.map((c) => [c.code, c]));
          const byPrefix = new Map<string, Customer>();
          for (const c of customers) if (c.itemPrefix) byPrefix.set(c.itemPrefix, c);
          // Account codes are the customer's letters and a number (ZZW001, ZZQ0001): letters
          // that start exactly one account's code name it.
          const codeLetters = new Map<string, Customer | null>();
          for (const c of customers) {
            const letters = /^([A-Z]+)\d+$/.exec(c.code)?.[1];
            if (letters) codeLetters.set(letters, codeLetters.has(letters) ? null : c);
          }
          const byName = new Map<string, Customer>();
          for (const c of customers) {
            const key = normalName(c.name);
            if (key && !byName.has(key)) byName.set(key, c);
          }
          const grades = new Map((yield* loadGrades).map((g) => [g.grade.toUpperCase(), g]));
          const styles = yield* loadStyles;

          const customerFor = (item: PreparedItem): Customer | null => {
            const matched = input.matches.get(item.customer_folder);
            if (matched !== undefined) return byCode.get(matched) ?? null;
            const letters = itemLetters(item.item_no);
            const prefixed = byPrefix.get(letters);
            if (prefixed) return prefixed;
            const coded = codeLetters.get(letters);
            if (coded && (coded.itemPrefix === null || coded.itemPrefix === letters)) return coded;
            if (item.customer_code) {
              const folder = byCode.get(item.customer_code) ?? byPrefix.get(item.customer_code);
              if (folder) return folder;
            }
            return byName.get(normalName(item.customer_name)) ?? null;
          };

          const results: Array<ItemResult> = [];
          const unmatched = new Map<string, number>();
          for (const item of input.items) {
            const result = (outcome: Outcome, customerCode: string | null, detail = "") =>
              results.push({
                itemNo: item.item_no,
                folder: `${item.customer_folder} / ${item.item_folder}`,
                outcome,
                customerCode,
                detail,
              });
            const customer = customerFor(item);
            if (customer === null) {
              unmatched.set(item.customer_folder, (unmatched.get(item.customer_folder) ?? 0) + 1);
              result("no customer", null);
              continue;
            }
            if (yield* taken(item.item_no)) {
              result("exists", customer.code, "already in RL One: left as it is");
              continue;
            }
            const letters = itemLetters(item.item_no);
            const owner = byPrefix.get(letters);
            if (owner && owner.code !== customer.code) {
              result(
                "letters belong to another customer",
                customer.code,
                `${letters} is ${owner.code}'s`,
              );
              continue;
            }

            const notMatched: Array<string> = [];
            const styleNo = styleNoOf(item);
            const fluteCode = STYLE_FLUTE[(item.flute ?? "").toUpperCase()] ?? "";
            const style =
              styleNo === null
                ? undefined
                : (styles.find((s) => s.styleNo === styleNo && s.fluteCode === fluteCode) ??
                  styles.find((s) => s.styleNo === styleNo));
            if (style === undefined)
              notMatched.push(`style ${styleNo ?? "?"} ${item.flute ?? ""}`.trim());
            const candidates = gradeCandidates(item);
            const grade = candidates.map((g) => grades.get(g.toUpperCase())).find(Boolean);
            if (grade === undefined && candidates.length > 0)
              notMatched.push(`board ${candidates[0]}`);
            if (candidates.length === 0) notMatched.push("board (none read)");

            const [length, width, depth] = item.size;
            const dieCut = /die|\bD\/?C\b/i.test(
              `${item.docket_type ?? ""} ${item.box_type ?? ""} ${item.description}`,
            );
            const priceUnitCode = item.price_unit || "EAC";
            const design: SpecDesignPatch = {
              description: item.description.slice(0, 200),
              customerRef: item.customer_ref.slice(0, 60),
              ...(style ? { styleId: style.id } : {}),
              ...(grade ? { supplierMaterialId: grade.supplierMaterialId } : {}),
              length16ths: sixteenths(length),
              width16ths: sixteenths(width),
              depth16ths: sixteenths(depth),
              dieCut,
              dieRef: (item.die_ref ?? "").slice(0, 60),
              printed: Boolean(item.plate_ref),
              printRef: (item.plate_ref ?? "").slice(0, 60),
              priceUnitCode,
              externalNotes: item.letter_notes.join("\n").slice(0, 2000),
            };

            const created = yield* Effect.gen(function* () {
              if (!owner && isCustomerItemPrefix(letters) && customer.itemPrefix === null) {
                // The customer's letters, as the OrderlineBOX import gives them: only when
                // the customer has none and nobody else has these.
                yield* sql`
                  UPDATE customers SET item_prefix = ${letters}
                  WHERE code = ${customer.code} AND item_prefix IS NULL
                    AND NOT EXISTS (SELECT 1 FROM customers WHERE item_prefix = ${letters})
                `;
                byPrefix.set(letters, { ...customer, itemPrefix: letters });
              }
              yield* specs.create({
                customerCode: customer.code,
                ...design,
                quoted: { itemNo: item.item_no, versionNo: 1, reference: item.item_no },
                aiConversion: {
                  sourceFile: `04 Quotes/${item.source_file}`.slice(0, 500),
                  confidence: item.confidence,
                  notes: aiNotes(item, notMatched),
                },
              });
              const cad = item.breaks.filter((b) => b.currency !== "USD" && b.price !== null);
              if (cad.length > 0 && cad.length === item.breaks.length) {
                yield* specs.setQtyBreaks(
                  { specNo: item.item_no },
                  cad.map((b) => ({ quantity: b.quantity, priceEach: b.price ?? 0 })),
                );
              }
              const source = item.source_file.split("/").at(-1) ?? "";
              for (const h of item.history) {
                yield* sql`
                  INSERT INTO spec_price_history (spec_id, priced_on, quantity, price,
                                                  price_unit_code, currency_code, increase_pct,
                                                  source, created_by)
                  SELECT s.id, ${h.priced_on}::date, ${h.quantity}, ${h.price}, ${priceUnitCode},
                         ${h.currency === "USD" ? "USD" : "CAD"}, ${h.increase_pct}, ${source},
                         ${IMPORT_USER.id}
                  FROM specs s WHERE s.item_no = ${item.item_no}
                  ON CONFLICT (spec_id, priced_on, quantity) DO NOTHING
                `;
              }
            }).pipe(
              sql.withTransaction,
              Effect.map(() => null),
              Effect.catchCause((cause) => Effect.succeed(String(cause).split("\n")[0] ?? "")),
            );
            if (created === null)
              result("created", customer.code, notMatched.map((n) => `no ${n}`).join("; "));
            else result("failed", customer.code, created);
          }
          return {
            dryRun: input.dryRun,
            results,
            unmatchedFolders: [...unmatched]
              .map(([folder, items]) => ({ folder, items }))
              .sort((a, b) => a.folder.localeCompare(b.folder)),
          } satisfies QuoteImportReport;
        });

        if (!input.dryRun) return yield* load.pipe(sql.withTransaction, Effect.orDie);
        return yield* load.pipe(
          Effect.flatMap((report) => Effect.fail(new DryRun({ report }))),
          sql.withTransaction,
          Effect.catchTag("DryRun", (e) => Effect.succeed(e.report)),
          Effect.orDie,
        );
      });

      return QuoteImport.of({ run });
    }),
  ).pipe(Layer.provide(SpecRepo.layer), Layer.provide(RouteOps.layer));
}
