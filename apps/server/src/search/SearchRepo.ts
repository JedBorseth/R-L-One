import {
  type GlobalSearchInput,
  type GlobalSearchResult,
  SEARCH_HITS_PER_KIND,
  SEARCH_KIND_PERMISSIONS,
  SEARCH_KINDS,
  SearchHit,
  type SearchKind,
  type StaffUser,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { decodeRows } from "../estimating/sqlSupport.ts";

/**
 * How like the words typed a name must be (pg_trgm's `word_similarity`, 0 to 1) to be offered
 * when nothing matched. A wrong, missing or swapped letter in a name of six or more scores
 * about 0.4 to 0.8.
 */
const SIMILAR_NAME = 0.4;

/** The text typed, and how it is looked up. Case and accents are left to SQL's `search_text`. */
const parseQuery = (query: string) => {
  const text = query
    // As `search_text` does, but before the text is split into words: "21 x 38" is one.
    // Only after a word that is a size so far, so a code like "ACME5X" keeps its own number.
    .replace(/["″“”]/g, "")
    .replace(/(?<=(?:^|\s)[\d./x×-]*\d)\s*[x×]\s*(?=\d)/gi, "x")
    .trim()
    .replace(/\s+/g, " ");
  const words = text === "" ? [] : [...new Set(text.split(" "))];
  // "(604) 555-0199" and "+1 604 555 0199" are both 6045550199.
  const digits = text.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  return {
    text,
    words,
    /** "5" is in nearly every document number, so a number this short finds only itself. */
    exactOnly: /^\d{1,2}$/.test(text),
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

      const hitColumns = sql.literal(`
        d.kind, d.key, d.number, d.title, d.subtitle, d.account_code AS "accountCode", d.status,
        d.is_open AS "isOpen", d.doc_date::text AS date`);
      const newestFirst = sql.literal("is_open DESC, doc_date DESC NULLS LAST, seq DESC");
      const limit = sql.literal(String(SEARCH_HITS_PER_KIND));

      /** `kinds` as rows, numbered in the order their groups are listed. */
      const kindRows = (kinds: ReadonlyArray<SearchKind>) =>
        sql`(VALUES ${sql.csv(kinds.map((kind, i) => sql`(${kind}::text, ${i}::int)`))}) AS k(kind, ord)`;

      /**
       * Each kind is searched on its own and stops at its five hits, so a word that is
       * everywhere costs no more than a rare one. Numbers are looked up apart from the text
       * for the same reason: ranking them in with the text matches would mean reading every
       * match before the first could be returned.
       *
       * Run `unprepared`: a prepared statement settles on one plan for every query, and a
       * rare word and a common one need different indexes.
       */
      const matches = Effect.fn("SearchRepo.matches")(function* (
        kinds: ReadonlyArray<SearchKind>,
        query: ReturnType<typeof parseQuery>,
      ) {
        const allWords = sql.and(
          query.words.map((w) => sql`d.haystack LIKE search_text(${`%${escapeLike(w)}%`})`),
        );
        const matchesText =
          query.phone === null
            ? allWords
            : sql`(${allWords} OR d.haystack LIKE ${`%${query.phone}%`})`;
        const isNumber = sql`IN (${sql.csv(query.numbers.map((n) => sql`search_text(${n})`))})`;
        // One word is the number itself; among several, the others have to match too.
        const andTheRest = query.words.length > 1 ? sql`AND ${allWords}` : sql``;
        const prefix = `${escapeLike(query.text)}%`;

        // OFFSET 0 keeps these on the number indexes: left to choose, Postgres walks the newest
        // index for a prefix it expects to meet early, and reads the whole kind when it doesn't.
        const startsAndText = sql`
          UNION ALL
          (SELECT 1, d.* FROM (
             SELECT * FROM search_documents d
             WHERE d.kind = k.kind AND d.number_key LIKE search_text(${prefix}) OFFSET 0) d
           ORDER BY ${newestFirst} LIMIT ${limit})
          UNION ALL
          (SELECT 1, d.* FROM (
             SELECT * FROM search_documents d
             WHERE d.kind = k.kind AND d.number_alt LIKE search_text(${prefix}) OFFSET 0) d
           ORDER BY ${newestFirst} LIMIT ${limit})
          UNION ALL
          (SELECT 2, d.* FROM search_documents d
           WHERE d.kind = k.kind AND ${matchesText}
           ORDER BY ${newestFirst} LIMIT ${limit})`;

        return yield* decodeHits(
          sql`
            WITH found AS (
              SELECT DISTINCT ON (k.ord, d.key) k.ord, d.*
              FROM ${kindRows(kinds)}
              CROSS JOIN LATERAL (
                (SELECT 0 AS rank, d.* FROM search_documents d
                 WHERE d.kind = k.kind AND d.number_key ${isNumber} ${andTheRest}
                 ORDER BY ${newestFirst} LIMIT ${limit})
                UNION ALL
                (SELECT 0, d.* FROM search_documents d
                 WHERE d.kind = k.kind AND d.number_alt ${isNumber} ${andTheRest}
                 ORDER BY ${newestFirst} LIMIT ${limit})
                ${query.exactOnly ? sql`` : startsAndText}
              ) d
              ORDER BY k.ord, d.key, d.rank
            ),
            placed AS (
              SELECT *, min(rank) OVER (PARTITION BY ord) AS best,
                     row_number() OVER (PARTITION BY ord ORDER BY rank, ${newestFirst}) AS place
              FROM found
            )
            SELECT ${hitColumns} FROM placed d
            WHERE place <= ${limit}
            ORDER BY best = 0 DESC, ord, place
          `.unprepared,
        );
      });

      /** Accounts whose name is like the words typed, closest first. */
      const similarNames = Effect.fn("SearchRepo.similarNames")(function* (
        kinds: ReadonlyArray<SearchKind>,
        text: string,
      ) {
        return yield* decodeHits(
          sql`
            SELECT ${hitColumns}
            FROM ${kindRows(kinds)}
            CROSS JOIN LATERAL (
              SELECT d.*, word_similarity(search_text(${text}), search_text(d.title)) AS likeness
              FROM search_documents d
              WHERE d.kind = k.kind
                AND word_similarity(search_text(${text}), search_text(d.title)) >= ${SIMILAR_NAME}
              ORDER BY likeness DESC, is_open DESC, seq DESC
              LIMIT ${limit}
            ) d
            ORDER BY k.ord, likeness DESC, is_open DESC, seq DESC
          `.unprepared,
        );
      });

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

        const hits = yield* matches(kinds, query);
        if (hits.length > 0) return { hits, approximate: false };

        const accounts = kinds.filter((kind) => kind === "customer" || kind === "supplier");
        const letters = query.text.match(/\p{L}/gu)?.length ?? 0;
        if (letters < 3 || accounts.length === 0) return { hits, approximate: false };
        const similar = yield* similarNames(accounts, query.text);
        return { hits: similar, approximate: similar.length > 0 };
      });

      return SearchRepo.of({ search });
    }),
  );
}
