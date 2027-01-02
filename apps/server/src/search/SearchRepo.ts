import {
  fractionsToDecimals,
  type GlobalSearchInput,
  type GlobalSearchResult,
  SEARCH_HITS_PER_KIND,
  SEARCH_KIND_PERMISSIONS,
  SEARCH_KINDS,
  SearchHit,
  type SearchKind,
  type StaffUser,
  sizeSpellings,
  withoutItemCode,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { decodeRows } from "../estimating/sqlSupport.ts";
import { nextDueOn } from "../sales/deliveries.ts";

/**
 * How like the words typed a name must be (pg_trgm's `word_similarity`, 0 to 1) to be offered
 * when nothing matched. A wrong, missing or swapped letter in a name of six or more scores
 * about 0.4 to 0.8.
 */
const SIMILAR_NAME = 0.4;

/**
 * How many of a kind's newest documents are read before its index is. Five matches among
 * them are its five newest, so a word in most documents of a kind is found there.
 */
const NEWEST = 250;

/**
 * How long a search may run. Hyperdrive does not pass a cancel on to the database, so a
 * search nobody waits for any more would otherwise run to the end.
 */
const STATEMENT_TIMEOUT = "3s";

/** The kinds whose documents hold phone numbers, and their digits (`search_digits`). */
const PHONE_KINDS: ReadonlySet<SearchKind> = new Set([
  "customer",
  "supplier",
  "contact",
  "supplier_contact",
]);

/** The text typed, and how it is looked up. Case and accents are left to SQL's `search_text`. */
const parseQuery = (query: string) => {
  // A board PO as its load tag shows it, the item's code after the number ("70158-Z1014A",
  // Trello card 120): the PO number alone, typed on its own or among other words.
  const text = withoutItemCode(query)
    .split(/\s+/)
    .map(withoutItemCode)
    .join(" ")
    // As `search_text` does, but before the text is split into words: "21 x 38" is one.
    .replace(/["″“”]/g, "")
    // Only between plain numbers: "ZZP12X 4471" is a code and a number, not a size.
    .replace(/(?<=(?:^|\s)[\dx×./-]*\d)\s*[x×]\s*(?=\d)/gi, "x")
    // A board sheet as screens show it: "39.25 × 78.5 in".
    .replace(/(x\d+(?:\.\d+|(?:\s+|-)\d+\/\d+)?)\s*in(?=\s|$)/gi, "$1")
    .trim()
    .replace(/\s+/g, " ");
  const words = text === "" ? [] : [...new Set(text.split(" "))];
  // "(604) 555-0199" and "+1 604 555 0199" are both 6045550199.
  const digits = text.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return {
    text,
    words,
    /**
     * The words with each size in the ways it may be written ("18.3125x12", "18 5/16x12",
     * "18-5/16x12"), or null when no size has a part of an inch.
     */
    sizes:
      sizeSpellings(text).length > 1
        ? fractionsToDecimals(text).split(" ").map(sizeSpellings)
        : null,
    /** "5" is in nearly every document number, so a number this short finds only itself. */
    exactOnly: /^\d{1,2}$/.test(text),
    /**
     * No word has three letters or digits in a row, which the trigram index needs to look
     * anything up ("zz", "a b"), so only a kind's newest documents are searched for them.
     */
    short: !words.some((w) => /[\p{L}\p{N}]{3}/u.test(w)),
    /** The pallet a number names, as its load tag has it: "274", "#274", or "P274" in the barcode. */
    palletId: /^P?#?\d{1,9}$/i.test(text) ? Number(text.replace(/\D/g, "")) : null,
    /** The digits of something punctuated like a phone number. */
    phone: digits.length >= 7 && /^[\d\s()+./-]+$/.test(text) ? digits : null,
    /** Numbers that count as exact: all of it, any word, and 0042 as 42 (a quote's number). */
    numbers: [
      ...new Set(
        [text, ...words].flatMap((n) => (/^0+\d+$/.test(n) ? [n, n.replace(/^0+/, "")] : [n])),
      ),
    ],
  };
};

/** `text` inside a LIKE pattern, matching only itself. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, "\\$&");

/**
 * Searches `search_documents`, which triggers keep in step with the records
 * (migrations/20261228170000_search_documents.sql).
 */
export class SearchRepo extends Context.Service<
  SearchRepo,
  {
    readonly search: (
      user: StaffUser,
      input: GlobalSearchInput,
    ) => Effect.Effect<GlobalSearchResult>;
  }
>()("rl-one/search/SearchRepo") {
  static readonly layer = Layer.effect(
    SearchRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const decodeHits = decodeRows(SearchHit);

      /** What a hit is made of, from a table or subquery named `d`. */
      const columns = sql.literal(
        "d.kind, d.key, d.number, d.title, d.subtitle, d.account_code, d.status, d.is_open, d.doc_date, d.seq",
      );
      const hitColumns = sql.literal(`
        d.kind, d.key, d.number, d.title, d.subtitle, d.account_code AS "accountCode", d.status,
        d.is_open AS "isOpen", d.doc_date::text AS date,
        CASE WHEN d.kind = 'order' THEN (
          SELECT min(${nextDueOn("l")}) FROM sales_order_lines l
          WHERE l.order_no = d.key::int AND l.status = 'open')::text END AS "dueOn"`);
      const newestFirst = sql.literal("is_open DESC, doc_date DESC NULLS LAST, seq DESC");
      const limit = sql.literal(String(SEARCH_HITS_PER_KIND));
      const newest = sql.literal(String(NEWEST));

      /**
       * `kinds` as rows, numbered in the order their groups are listed, and whether their
       * documents hold phone numbers.
       */
      const kindRows = (kinds: ReadonlyArray<SearchKind>) =>
        sql`(VALUES ${sql.csv(
          kinds.map(
            (kind, i) =>
              sql`(${kind}::text, ${i}::int, ${sql.literal(String(PHONE_KINDS.has(kind)))})`,
          ),
        )}) AS k(kind, ord, phones)`;

      /**
       * Each kind is searched on its own and stops at its five hits, so a word that is
       * everywhere costs no more than a rare one. Numbers are looked up apart from the text
       * for the same reason: ranking them in with the text matches would mean reading every
       * match before the first could be returned.
       *
       * The text is first looked for in the kind's newest documents, and only when fewer than
       * five of those have it, in the trigram index. Left to choose, Postgres picks one plan
       * for every kind from counts over all of them: for a word common in some kinds it walks
       * each kind newest first expecting to stop soon, and reads the whole of a kind that
       * never has it. Text with nothing the index can look up (`short`, as "zz" or "a b") is
       * looked for only among the newest, in the text and as the start of a number; a whole
       * number or code is still looked up everywhere.
       *
       * Never prepared (`withSettings` sends it unnamed): a prepared statement settles on one
       * plan for every query, and a rare word and a common one need different indexes.
       */
      const matches = (kinds: ReadonlyArray<SearchKind>, query: ReturnType<typeof parseQuery>) => {
        const has = (w: string) => sql`d.haystack LIKE search_text(${`%${escapeLike(w)}%`})`;
        const typed = sql.and(query.words.map(has));
        // Records hold a size in decimals, in fractions or both, whichever way it is typed.
        const allWords =
          query.sizes === null
            ? typed
            : sql.or([typed, sql.and(query.sizes.map((w) => sql.or(w.map(has))))]);
        // Only documents with phone numbers are looked through for one's digits. Typed as
        // bare digits, those digits hold the words, so they are all that is looked for.
        const phone =
          query.phone === null
            ? null
            : /^\d+$/.test(query.text)
              ? sql`d.haystack LIKE ${`%${query.phone}%`}`
              : sql`(${allWords} OR d.haystack LIKE ${`%${query.phone}%`})`;
        const matchesText =
          phone === null ? allWords : sql`CASE WHEN k.phones THEN ${phone} ELSE ${allWords} END`;
        const isNumber = sql`IN (${sql.csv(query.numbers.map((n) => sql`search_text(${n})`))})`;
        // One word is the number itself; among several, the others have to match too.
        const andTheRest = query.words.length > 1 ? sql`AND ${allWords}` : sql``;
        const prefix = sql`search_text(${`${escapeLike(query.text)}%`})`;

        const exact = sql`
          (SELECT 0 AS rank, ${columns} FROM search_documents d
           WHERE d.kind = k.kind AND d.number_key ${isNumber} ${andTheRest}
           ORDER BY ${newestFirst} LIMIT ${limit})
          UNION ALL
          (SELECT 0, ${columns} FROM search_documents d
           WHERE d.kind = k.kind AND d.number_alt ${isNumber} ${andTheRest}
           ORDER BY ${newestFirst} LIMIT ${limit})`;

        const shortText = sql`
          WITH latest AS MATERIALIZED (
            SELECT ${columns}, d.number_key, d.number_alt, d.haystack FROM search_documents d
            WHERE d.kind = k.kind ORDER BY ${newestFirst} LIMIT ${newest})
          ${exact}
          UNION ALL
          (SELECT 1, ${columns} FROM latest d
           WHERE d.number_key LIKE ${prefix} OR d.number_alt LIKE ${prefix}
           ORDER BY ${newestFirst} LIMIT ${limit})
          UNION ALL
          (SELECT 2, ${columns} FROM latest d WHERE ${matchesText}
           ORDER BY ${newestFirst} LIMIT ${limit})`;

        // The trigram index, for when the newest documents hold fewer than five matches. The
        // test is made once per kind, before any of the index is read.
        const fromIndex = (gate: Statement.Fragment, text: Statement.Fragment) => sql`
          UNION ALL
          (SELECT 2, ${columns} FROM (
             SELECT ${columns} FROM search_documents d
             WHERE d.kind = k.kind AND ${text} OFFSET 0) d
           WHERE ${gate} (SELECT count(*) FROM probe) < ${limit}
           ORDER BY ${newestFirst} LIMIT ${limit})`;
        // OFFSET 0 keeps these on the number and trigram indexes: left to choose, Postgres walks
        // the newest index for a prefix or a word it expects to meet early, and reads the whole
        // kind when it doesn't.
        const text = sql`
          WITH probe AS MATERIALIZED (
            SELECT ${columns} FROM (
              SELECT ${columns}, d.haystack FROM search_documents d
              WHERE d.kind = k.kind ORDER BY ${newestFirst} LIMIT ${newest}) d
            WHERE ${matchesText}
            ORDER BY ${newestFirst} LIMIT ${limit})
          ${exact}
          UNION ALL
          (SELECT 1, ${columns} FROM (
             SELECT ${columns} FROM search_documents d
             WHERE d.kind = k.kind AND d.number_key LIKE ${prefix} OFFSET 0) d
           ORDER BY ${newestFirst} LIMIT ${limit})
          UNION ALL
          (SELECT 1, ${columns} FROM (
             SELECT ${columns} FROM search_documents d
             WHERE d.kind = k.kind AND d.number_alt LIKE ${prefix} OFFSET 0) d
           ORDER BY ${newestFirst} LIMIT ${limit})
          UNION ALL
          (SELECT 2, ${columns} FROM probe d)
          ${
            phone === null
              ? fromIndex(sql``, allWords)
              : sql`${fromIndex(sql`NOT k.phones AND`, allWords)} ${fromIndex(sql`k.phones AND`, phone)}`
          }`;

        // Pallets are no documents: they change with every movement, and are only ever looked for
        // by the whole number on their load tag. Board is kept by the sheet, not by pallet.
        const pallet =
          query.palletId === null || !kinds.includes("pallet")
            ? sql``
            : sql`
              UNION ALL
              SELECT ${kinds.indexOf("pallet")}::int, 0, 'pallet', pa.id::text, '#' || pa.id,
                     concat_ws(' · ', p.part_no, nullif(p.description, '')),
                     CASE WHEN pa.quantity > 0
                          THEN concat_ws(' · ', 'At ' || pa.location_code,
                                         trim_scale(pa.quantity)::text || ' on it',
                                         'job ' || pa.works_order_no)
                          ELSE 'Used up; last at ' || pa.location_code END,
                     p.customer_code, '', pa.quantity > 0, NULL::date, pa.id::bigint
              FROM pallets pa JOIN parts p ON p.id = pa.part_id
              WHERE pa.id = ${query.palletId}::int AND p.kind <> 'board'`;

        return sql`
            WITH documents AS (
              SELECT DISTINCT ON (k.ord, d.key) k.ord, d.rank, ${columns}
              FROM ${kindRows(kinds)}
              CROSS JOIN LATERAL (
                ${query.exactOnly ? exact : query.short ? shortText : text}
              ) d
              ORDER BY k.ord, d.key, d.rank
            ),
            found AS (SELECT * FROM documents ${pallet}),
            placed AS (
              SELECT *, min(rank) OVER (PARTITION BY ord) AS best,
                     row_number() OVER (PARTITION BY ord ORDER BY rank, ${newestFirst}) AS place
              FROM found
            )
            SELECT ${hitColumns} FROM placed d
            WHERE place <= ${limit}
            ORDER BY best = 0 DESC, ord, place
          `;
      };

      /**
       * Accounts whose name is like the words typed, closest first. `<%` is `word_similarity`
       * at least `pg_trgm.word_similarity_threshold`, which the search sets to `SIMILAR_NAME`,
       * and finds them in the index of account names.
       */
      const similarNames = (kinds: ReadonlyArray<SearchKind>, text: string) =>
        sql`
            SELECT ${hitColumns}
            FROM ${kindRows(kinds)}
            CROSS JOIN LATERAL (
              SELECT ${columns},
                     word_similarity(search_text(${text}), search_text(d.title)) AS likeness
              FROM search_documents d
              WHERE d.kind = k.kind AND d.kind IN ('customer', 'supplier')
                AND search_text(${text}) <% search_text(d.title)
              ORDER BY likeness DESC, is_open DESC, seq DESC
              LIMIT ${limit}
            ) d
            ORDER BY k.ord, likeness DESC, is_open DESC, seq DESC
          `;

      /**
       * Settings for the statement sent after them, as `SET LOCAL`: they last until the end of
       * the transaction, so without one they are gone before the search runs. A migration turns
       * JIT off for the whole database (20270109000000_faster_search), but a pooled connection
       * opened before it keeps JIT until it reconnects.
       */
      const settings = sql`
        SELECT set_config('statement_timeout', ${STATEMENT_TIMEOUT}, true),
               set_config('jit', 'off', true),
               set_config('pg_trgm.word_similarity_threshold', ${String(SIMILAR_NAME)}, true)
      `;

      const search = Effect.fn("SearchRepo.search")(function* (
        user: StaffUser,
        input: GlobalSearchInput,
      ) {
        const kinds = SEARCH_KINDS.filter(
          (kind) =>
            user.can(SEARCH_KIND_PERMISSIONS[kind]) &&
            (input.kinds === undefined || input.kinds.includes(kind)),
        );
        const query = parseQuery(input.query);
        if (query.words.length === 0 || kinds.length === 0) return { hits: [], approximate: false };

        /**
         * `statement` with the settings, in three round trips: BEGIN, the two together, COMMIT.
         * The transaction has to be opened here. The worker's client (`@alchemy.run/sql`) has no
         * batch of its own outside one: it sends each statement as its own transaction, which
         * drops the settings before the search. Inside one, `sql.batch` reaches the Postgres
         * client, which sends both at once and unnamed.
         *
         * A search that runs out of time is a defect: the contract has no error for it.
         */
        const withSettings = (statement: Statement.Statement<object>) =>
          decodeHits(
            sql
              .withTransaction(sql.batch([settings, statement]))
              .pipe(Effect.map(([, rows]) => rows)),
          );

        const hits = yield* withSettings(matches(kinds, query));
        if (hits.length > 0) return { hits, approximate: false };

        const accounts = kinds.filter((kind) => kind === "customer" || kind === "supplier");
        const letters = query.text.match(/\p{L}/gu)?.length ?? 0;
        if (letters < 3 || accounts.length === 0) return { hits, approximate: false };
        const similar = yield* withSettings(similarNames(accounts, query.text));
        return { hits: similar, approximate: similar.length > 0 };
      });

      return SearchRepo.of({ search });
    }),
  );
}
