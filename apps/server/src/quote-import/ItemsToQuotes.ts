import { AiConfidence, type CurrentUser } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { SpecDeletionRepo } from "../price-changes/SpecDeletionRepo.ts";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuoteRepo } from "../quoting/QuoteRepo.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { oldQuoteShape } from "./OldQuote.ts";
import { QUOTES_ROOT } from "./QuoteFiles.ts";
import { clipNotes, eachAlone, saveImportUser } from "./QuoteImport.ts";

/**
 * Turns the items the quote import first made into the quotes it makes now (docs/quote-import.md,
 * "Items loaded before they were quotes"). It reads them from the database, not the old files,
 * so what was corrected on them since comes too. Run once per database; an item is left as it
 * is once a person has checked it or put it to use.
 */

const REASON =
  "Made an unchecked quote again: read from an old quote letter (docs/quote-import.md)";

const LoadedItem = Schema.Struct({
  specId: Schema.Int,
  itemNo: Schema.String,
  customerCode: Schema.String,
  description: Schema.String,
  customerRef: Schema.String,
  styleNo: Schema.NullOr(Schema.String),
  board: Schema.NullOr(Schema.String),
  length: Schema.Number,
  width: Schema.Number,
  depth: Schema.Number,
  dieCut: Schema.Boolean,
  dieRef: Schema.String,
  printed: Schema.Boolean,
  printRef: Schema.String,
  priceUnitCode: Schema.String,
  externalNotes: Schema.String,
  internalNotes: Schema.String,
  sourceFile: Schema.String,
  convertedAt: Schema.Date,
  confidence: AiConfidence,
  notes: Schema.String,
  /** Why it stays an item; empty when it moves. */
  keep: Schema.String,
  breaks: Schema.Array(Schema.Struct({ quantity: Schema.Int, price: Schema.Number })),
});
type LoadedItem = typeof LoadedItem.Type;

export interface MovedItem {
  readonly itemNo: string;
  readonly customerCode: string;
  readonly outcome: "moved" | "left as an item" | "failed";
  /** The quote type it became, why it was left, or what failed. */
  readonly detail: string;
}

/** What the import's notes on an item say that its fields don't. */
export const fromNotes = (notes: string) => ({
  quoteDate: /^Quote letter .*?dated (\d{4}-\d{2}-\d{2})\s*$/m.exec(notes)?.[1] ?? null,
  cellLayout: /^Cell layout: (.+)$/m.exec(notes)?.[1]?.trim() ?? null,
  /** A board read whole that RL One's materials had no grade for. */
  board: /^Not matched: board ((?!\(none read\)).+)$/m.exec(notes)?.[1]?.trim() ?? null,
  /** The notes without what was said about matching materials and styles: a quote needs neither. */
  kept: notes
    .split("\n")
    .filter((line) => !line.startsWith("Not matched: "))
    .join("\n"),
});

export class ItemsToQuotes extends Context.Service<
  ItemsToQuotes,
  {
    /** Moves every item the import loaded, or only `itemNos`; `dryRun` rolls each back. */
    readonly run: (input: {
      readonly dryRun: boolean;
      readonly itemNos?: ReadonlyArray<string>;
    }) => Effect.Effect<ReadonlyArray<MovedItem>, never, CurrentUser>;
  }
>()("rl-one/ItemsToQuotes") {
  static readonly layer = Layer.effect(
    ItemsToQuotes,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const quotes = yield* QuoteRepo;
      const deletions = yield* SpecDeletionRepo;

      const loaded = (itemNos: ReadonlyArray<string> | undefined) =>
        sql`
          SELECT s.id AS "specId", s.item_no AS "itemNo", s.customer_code AS "customerCode",
                 v.description, v.customer_ref AS "customerRef",
                 ltrim(st.style_no, '0') AS "styleNo", m.grade AS board,
                 v.length_16ths / 16.0::float8 AS length, v.width_16ths / 16.0::float8 AS width,
                 v.depth_16ths / 16.0::float8 AS depth, v.die_cut AS "dieCut",
                 v.die_ref AS "dieRef", v.printed, v.print_ref AS "printRef",
                 v.price_unit_code AS "priceUnitCode", v.external_notes AS "externalNotes",
                 v.internal_notes AS "internalNotes", s.ai_source_file AS "sourceFile",
                 s.ai_converted_at AS "convertedAt", s.ai_confidence AS confidence,
                 s.ai_notes AS notes,
                 CASE
                   WHEN s.ai_reviewed_at IS NOT NULL THEN 'a person has checked it'
                   WHEN v.status = 'approved' THEN 'it is approved'
                   WHEN s.archived THEN 'it is archived'
                   WHEN s.latest_version > 1 THEN 'it has more than one version'
                   WHEN EXISTS (SELECT 1 FROM quotes q
                                WHERE q.item_no = s.item_no OR q.reference = s.item_no
                                   OR q.spec_id = s.id) THEN 'a quote has its number'
                   WHEN EXISTS (SELECT 1 FROM parts p WHERE p.spec_version_id = v.id)
                     THEN 'it has a part'
                   WHEN EXISTS (SELECT 1 FROM spec_route_ops r WHERE r.spec_version_id = v.id)
                     OR EXISTS (SELECT 1 FROM spec_charges c WHERE c.spec_version_id = v.id)
                     OR EXISTS (SELECT 1 FROM spec_components c
                                WHERE c.spec_version_id = v.id OR c.component_spec_id = s.id)
                     OR EXISTS (SELECT 1 FROM spec_documents d WHERE d.spec_id = s.id)
                     OR EXISTS (SELECT 1 FROM spec_samples x WHERE x.spec_id = s.id)
                     OR EXISTS (SELECT 1 FROM spec_flags f WHERE f.spec_id = s.id)
                     OR EXISTS (SELECT 1 FROM item_run_notes n WHERE n.spec_id = s.id)
                     OR EXISTS (SELECT 1 FROM tooling_needs t WHERE t.spec_id = s.id)
                     OR EXISTS (SELECT 1 FROM crm_tasks t WHERE t.spec_id = s.id)
                     THEN 'someone has added to it'
                   ELSE ''
                 END AS keep,
                 coalesce((SELECT json_agg(json_build_object(
                             'quantity', b.quantity, 'price', b.price_each::float8)
                             ORDER BY b.quantity)
                           FROM spec_qty_breaks b WHERE b.spec_version_id = v.id), '[]') AS breaks
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
          LEFT JOIN styles st ON st.id = v.style_id
          LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
          LEFT JOIN materials m ON m.id = sm.material_id
          WHERE s.ai_source_file LIKE ${`${QUOTES_ROOT}%`}
            -- A checked quote converted to this item passes its source on: never a load.
            AND NOT EXISTS (SELECT 1 FROM quotes q WHERE q.spec_id = s.id)
            ${itemNos === undefined ? sql`` : sql`AND s.item_no IN ${sql.in(itemNos)}`}
          ORDER BY s.id
        `.pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(LoadedItem))), Effect.orDie);

      const move = Effect.fn("ItemsToQuotes.move")(function* (
        item: LoadedItem,
        ctx: Effect.Success<ReturnType<typeof quotes.context>>,
      ) {
        const read = fromNotes(item.notes);
        const shape = oldQuoteShape(
          {
            styleNo: item.styleNo,
            description: item.description,
            length: item.length,
            width: item.width,
            depth: item.depth,
            dieCut: item.dieCut,
            dieRef: item.dieRef,
            printed: item.printed,
            printRef: item.printRef,
            board: item.board ?? read.board,
            cellLayout: read.cellLayout,
            breaks: item.breaks,
            priceUnitCode: item.priceUnitCode,
          },
          ctx,
        );
        yield* saveImportUser(sql);
        const quote = yield* quotes.importOld(
          {
            itemNo: item.itemNo,
            customerCode: item.customerCode,
            title: item.description,
            yourRef: item.customerRef,
            quoteDate: read.quoteDate,
            customerNotes: item.externalNotes,
            aiConversion: {
              sourceFile: item.sourceFile,
              confidence: item.confidence,
              notes: clipNotes([read.kept, ...shape.notes].filter(Boolean).join("\n")),
            },
            convertedAt: item.convertedAt,
            shape: {
              ...shape,
              internalNotes: [item.internalNotes, shape.internalNotes].filter(Boolean).join("\n"),
            },
          },
          ctx,
        );
        // Moved, not copied, and before the item goes: deleting it deletes what is left on it.
        // One statement: a run is a thousand items, each many trips to a distant database.
        const from = item.itemNo.toUpperCase();
        const to = String(quote.quoteNo);
        yield* sql`
          WITH history AS (
            UPDATE spec_price_history SET spec_id = NULL, quote_id = ${quote.id}
            WHERE spec_id = ${item.specId}
          ), files AS (
            UPDATE attachments SET spec_id = NULL, quote_id = ${quote.id}
            WHERE spec_id = ${item.specId}
          ), talk AS (
            UPDATE comments SET record_kind = 'quote', record_key = ${to}
            WHERE record_kind = 'spec' AND record_key = ${from}
          ), watchers AS (
            UPDATE record_watches SET record_kind = 'quote', record_key = ${to}
            WHERE record_kind = 'spec' AND record_key = ${from}
          )
          UPDATE notifications
          SET record_kind = 'quote', record_key = ${to}, path = ${`/quotes/${to}`}
          WHERE record_kind = 'spec' AND record_key = ${from}
        `;
        const gone = yield* deletions.remove({ specNos: [item.itemNo], reason: REASON });
        if (!gone.includes(item.itemNo)) {
          const [why] = yield* deletions.check([item.itemNo]);
          return yield* Effect.die(why?.refusal ?? "The item could not be deleted");
        }
        return shape.quoteType;
      });

      const run = Effect.fn("ItemsToQuotes.run")(function* (input: {
        readonly dryRun: boolean;
        readonly itemNos?: ReadonlyArray<string>;
      }) {
        const items = yield* loaded(input.itemNos);
        const ctx = yield* quotes.context();
        const out: Array<MovedItem> = [];
        for (const item of items) {
          const about = { itemNo: item.itemNo, customerCode: item.customerCode };
          if (item.keep !== "") {
            out.push({ ...about, outcome: "left as an item", detail: item.keep });
            continue;
          }
          const moved = yield* eachAlone(sql, input.dryRun, move(item, ctx));
          out.push(
            "failed" in moved
              ? { ...about, outcome: "failed", detail: moved.failed }
              : { ...about, outcome: "moved", detail: moved.value },
          );
        }
        return out;
      });

      return ItemsToQuotes.of({ run });
    }),
  ).pipe(
    Layer.provide(SpecDeletionRepo.layer),
    Layer.provide(QuoteRepo.layer),
    Layer.provide(QuotingSetupRepo.layer),
    Layer.provide(QuoteEngines.layer),
  );
}
