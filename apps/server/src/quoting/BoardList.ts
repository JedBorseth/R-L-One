import {
  type AddBoardInput,
  AddedBoard,
  AlreadyExists,
  ANY_ORDER_FT2,
  bandOf,
  bandPrice,
  HOME_CURRENCY,
  PriceBook,
  UnknownReference,
  ValidationFailed,
  wallOfFlute,
  withBandPrice,
} from "@rl-one/domain";
import {
  boardMaterialName,
  boardSpecOf,
  bookListsBoard,
  DEFAULT_SETTINGS,
  ectOfGradeKey,
  emptyPriceBookBody,
  isBoardMaterial,
  makeBoardPricer,
  STOCK_FLUTES,
  stockSheetBoardSpec,
  withAnsweredPrice,
  withQuotedBoard,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { EstimatingRepo } from "../estimating/EstimatingRepo.ts";
import { PriceBookRepo } from "./PriceBookRepo.ts";

const decodeSuppliers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ name: Schema.String, inactive: Schema.Boolean })),
);
const decodeSupplierMoney = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ name: Schema.String, currencyCode: Schema.String })),
);
const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String })),
);

/** A supplier's answer for board sheets of a grade, to be kept as its price. */
export interface AnsweredBoardPrice {
  readonly supplierCode: string;
  readonly materialId: number;
  readonly grade: string;
  readonly fluteCode: string | null;
  readonly width16ths: number;
  readonly length16ths: number;
  /** The order it was given for, ft². */
  readonly ft2: number;
  /** In the supplier's currency. */
  readonly perMsf: number;
  /** Why the price changed, in the history. */
  readonly reason: string;
}

/** What keeping an answer changes: the prices orders of its size start from, now and then. */
export interface KeptBoardPrice {
  readonly orders: string;
  readonly buyingNow: number | null;
  readonly buyingThen: number | null;
  readonly quotingNow: number | null;
  readonly quotingThen: number | null;
  readonly note: string;
}

const ft2Text = (n: number) => Math.round(n).toLocaleString("en-CA");

/**
 * "Also add it to the board list for everyone" (docs/quoting.md, "A board that isn't listed").
 * One board is three records: the grade (`materials`, what items are made of), the supplier's
 * price for it (`supplier_materials`, what purchasing buys at) and a row in the supplier's
 * price book (what quotes price from). Each goes through its own repo, in one transaction.
 */
export class BoardList extends Context.Service<
  BoardList,
  {
    /** `actor` is the auth_user id stamped on the price book. */
    readonly add: (
      input: AddBoardInput,
      actor: string | null,
    ) => Effect.Effect<AddedBoard, AlreadyExists | UnknownReference | ValidationFailed>;
    /**
     * Keeps a supplier's answer to a quote request as its price for orders of that size: in the
     * prices purchasing keeps for the grade, and on the supplier's price book, which quotes are
     * priced from (and purchasing too, for a grade it keeps no prices of its own for). With
     * `save` false it only says what would change.
     */
    readonly keepAnswer: (
      input: AnsweredBoardPrice,
      options: { readonly save: boolean; readonly actor: string | null },
    ) => Effect.Effect<KeptBoardPrice, ValidationFailed>;
  }
>()("rl-one/quoting/BoardList") {
  static readonly layer = Layer.effect(
    BoardList,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const estimating = yield* EstimatingRepo;
      const books = yield* PriceBookRepo;

      /** The grade for this board, made when the board list has none. */
      const ensureMaterial = Effect.fn("BoardList.ensureMaterial")(function* (
        input: AddBoardInput,
        flute: string,
      ) {
        const same = (yield* estimating.listMaterials({ includeInactive: true })).filter((m) =>
          isBoardMaterial(input, m.grade, m.fluteCode),
        );
        const found = same.find((m) => m.active);
        // A grade without a make-up takes the quote's; one with its own keeps it, and the
        // quote's board carries the quote's to the item instead.
        if (found && input.combination !== undefined && found.boardCombination === null) {
          return yield* estimating
            .updateMaterial({ id: found.id, boardCombination: input.combination })
            .pipe(Effect.catchTag(["NotFound", "AlreadyExists", "InvalidState"], Effect.die));
        }
        if (found) return found;
        if (same[0]) {
          return yield* new ValidationFailed({
            message: `${same[0].grade} is on the board list but inactive: make it active under Setup › Board grades`,
          });
        }
        const known = yield* sql`SELECT code FROM flutes WHERE code = ${flute}`.pipe(
          Effect.flatMap(decodeCodes),
          Effect.orDie,
        );
        return yield* estimating
          .createMaterial({
            grade: boardMaterialName(input),
            // A flute RL One has no record of is still read from the grade's name.
            fluteCode: known.length > 0 ? flute : null,
            boardType: input.wall === "DW" ? "double" : "single",
            ect: input.ect,
            ...(input.combination === undefined ? {} : { boardCombination: input.combination }),
          })
          .pipe(Effect.catchTag("NotFound", Effect.die));
      });

      const ensureSupplierPrice = Effect.fn("BoardList.ensureSupplierPrice")(function* (
        input: AddBoardInput,
        materialId: number,
      ) {
        const [found] = yield* estimating.listSupplierMaterials({
          materialId,
          supplierCode: input.supplierCode,
          includeInactive: true,
        });
        if (found && !found.active) {
          return yield* new ValidationFailed({
            message: `${input.supplierCode}'s price for ${found.grade} is inactive: make it active under Setup › Board grades`,
          });
        }
        // A price purchasing already keeps is theirs to change, not the quote's.
        if (found && found.bands.length > 0) return found;
        return yield* estimating
          .upsertSupplierMaterial({
            materialId,
            supplierCode: input.supplierCode,
            ...(input.currency === undefined ? {} : { currencyCode: input.currency }),
            bands: [{ fromFt2: 0, toFt2: ANY_ORDER_FT2, pricePerMsf: input.perMSF }],
            reason: "Board added from a quote",
          })
          .pipe(Effect.catchTag("NotFound", Effect.die));
      });

      /** A free price book code for a supplier: its own code, else that with a number. */
      const freeBookCode = Effect.fn("BoardList.freeBookCode")(function* (supplierCode: string) {
        const taken = new Set((yield* books.list(true)).map((b) => b.code));
        if (!taken.has(supplierCode)) return supplierCode;
        for (let i = 2; ; i++) {
          const n = String(i);
          const code = `${supplierCode.slice(0, 10 - n.length)}${n}`;
          if (!taken.has(code)) return code;
        }
      });

      /** The books are locked and read here, so there is no older copy to refuse. */
      const saveBook = (...args: Parameters<typeof books.upsert>) =>
        books.upsert(...args).pipe(Effect.catchTag("InvalidState", Effect.die));

      const ensureBook = Effect.fn("BoardList.ensureBook")(function* (
        input: AddBoardInput,
        supplierName: string,
        actor: string | null,
      ) {
        const currency = input.currency ?? "CAD";
        // Hold the supplier's books, so an edit on Setup › Board prices isn't overwritten.
        yield* sql`
          SELECT code FROM board_price_books
          WHERE supplier_code = ${input.supplierCode} AND active FOR UPDATE
        `.pipe(Effect.orDie);
        const own = (yield* books.list(false)).filter((b) => b.supplierCode === input.supplierCode);
        const listing = own.find((b) => bookListsBoard(b, input));
        if (listing) {
          if (input.onlyMissing) return listing;
          return yield* new AlreadyExists({
            entity: "Board",
            key: `${boardMaterialName(input)} at ${listing.name}`,
          });
        }
        const book = own.find((b) => b.currency === currency && b.body.tiers.length > 0);
        if (book) {
          return yield* saveBook(
            {
              code: book.code,
              name: book.name,
              body: withQuotedBoard(book.body, input),
              reason: `${boardMaterialName(input)} added from a quote`,
            },
            actor,
          );
        }
        if (own[0] && own[0].currency !== currency) {
          const text = own[0].currency === "USD" ? "US$" : "CA$";
          return yield* new ValidationFailed({
            message: `${own[0].name} is a ${text} price list: type the price in ${text}`,
          });
        }
        return yield* saveBook(
          {
            code: yield* freeBookCode(input.supplierCode),
            name: supplierName,
            supplierCode: input.supplierCode as NonNullable<AddBoardInput["supplierCode"]>,
            currency,
            body: withQuotedBoard(emptyPriceBookBody(), input),
          },
          actor,
        );
      });

      const add = Effect.fn("BoardList.add")(function* (raw: AddBoardInput, actor: string | null) {
        const flute = raw.flute.trim().toUpperCase();
        const input: AddBoardInput = { ...raw, flute };
        // Only a flute the grade's name can be read back from: the job finds its board by it.
        if (!STOCK_FLUTES.includes(flute)) {
          return yield* new ValidationFailed({
            message: `Pick the board's flute: ${STOCK_FLUTES.join(", ")}`,
          });
        }
        if (wallOfFlute(flute) !== input.wall) {
          return yield* new ValidationFailed({
            message: `${flute} flute is ${input.wall === "SW" ? "double" : "single"} wall: pick a ${input.wall === "SW" ? "single" : "double"}-wall flute`,
          });
        }
        return yield* Effect.gen(function* () {
          // Two people adding the same board at once: the second sees the first's records.
          yield* sql`SELECT pg_advisory_xact_lock(hashtext('rl-one/board-list'))`.pipe(
            Effect.orDie,
          );
          const [supplier] = yield* sql`
            SELECT name, inactive FROM suppliers WHERE code = ${input.supplierCode}
          `.pipe(Effect.flatMap(decodeSuppliers), Effect.orDie);
          if (!supplier) {
            return yield* new UnknownReference({
              field: "supplierCode",
              value: input.supplierCode,
            });
          }
          if (supplier.inactive) {
            return yield* new ValidationFailed({ message: `${supplier.name} is inactive` });
          }
          const book = yield* ensureBook(input, supplier.name, actor);
          const material = yield* ensureMaterial(input, flute);
          const price = yield* ensureSupplierPrice(input, material.id);
          return new AddedBoard({
            bookCode: book.code,
            bookName: book.name,
            grade: `ECT${input.ect}`,
            materialId: material.id,
            materialGrade: material.grade,
            supplierMaterialId: price.id,
          });
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      const keepAnswer = Effect.fn("BoardList.keepAnswer")(function* (
        input: AnsweredBoardPrice,
        { save, actor }: { readonly save: boolean; readonly actor: string | null },
      ) {
        return yield* Effect.gen(function* () {
          if (save) {
            yield* sql`SELECT pg_advisory_xact_lock(hashtext('rl-one/board-list'))`.pipe(
              Effect.orDie,
            );
            yield* sql`
              SELECT code FROM board_price_books
              WHERE supplier_code = ${input.supplierCode} AND active FOR UPDATE
            `.pipe(Effect.orDie);
          }
          const [supplier] = yield* sql`
            SELECT name, currency_code AS "currencyCode" FROM suppliers
            WHERE code = ${input.supplierCode}
          `.pipe(Effect.flatMap(decodeSupplierMoney), Effect.orDie);
          const { name, currencyCode } = supplier!;
          const [own] = yield* estimating.listSupplierMaterials({
            materialId: input.materialId,
            supplierCode: input.supplierCode,
            includeInactive: true,
          });
          if (own && own.currencyCode !== currencyCode && own.bands.length > 0) {
            return yield* new ValidationFailed({
              message: `${name}'s prices for ${own.grade} are kept in ${own.currencyCode}, and this one is in ${currencyCode}: change them under Setup › Board grades`,
            });
          }

          const notes: Array<string> = [];
          const spec = stockSheetBoardSpec({
            grade: input.grade,
            fluteCode: input.fluteCode,
            sheetW: input.width16ths / 16,
            sheetL: input.length16ths / 16,
            bookCode: "",
          });
          const ect = spec ? ectOfGradeKey(spec.grade) : null;
          const currency =
            currencyCode === "USD" || currencyCode === HOME_CURRENCY ? currencyCode : null;
          const board: AddBoardInput | null =
            spec !== null && spec.flute !== null && ect !== null && currency !== null
              ? {
                  ect,
                  wall: spec.wall,
                  flute: spec.flute,
                  liner: spec.liner,
                  supplierCode: input.supplierCode as AddBoardInput["supplierCode"],
                  perMSF: input.perMsf,
                  currency,
                }
              : null;
          const msf = input.ft2 / 1000;
          const pricedAt = (book: PriceBook) => {
            if (board === null) return null;
            const now = makeBoardPricer([book], DEFAULT_SETTINGS).resolve(
              boardSpecOf(board, book.code),
              msf,
            );
            return now.ok ? now.perMSF : null;
          };

          // The price list quotes are priced from.
          const lists = (yield* books.list(false)).filter(
            (b) => b.supplierCode === input.supplierCode,
          );
          const book = lists.find((b) => b.currency === currency && b.body.tiers.length > 0);
          let quotingNow: number | null = null;
          let quotingThen: number | null = null;
          let tierText = "";
          if (board === null) {
            notes.push(
              "Quotes are not priced from it: the grade's name doesn't give an ECT and a flute.",
            );
          } else if (book) {
            const answer = withAnsweredPrice(book, board, msf);
            quotingNow = pricedAt(book);
            quotingThen = pricedAt(new PriceBook({ ...book, body: answer.body }));
            tierText = answer.tier.label;
            if (quotingThen !== null && quotingThen < input.perMsf - 0.005) {
              notes.push(
                `${book.name} has it cheaper on its printed list, so quotes stay at that: check with the supplier whether the list still holds.`,
              );
            }
            if (save) {
              yield* saveBook(
                { code: book.code, name: book.name, body: answer.body, reason: input.reason },
                actor,
              ).pipe(Effect.catchTag("UnknownReference", Effect.die));
            }
          } else if (lists[0]) {
            notes.push(
              `Quotes are not priced from it: ${lists[0].name} is a price list in ${lists[0].currency}.`,
            );
          } else {
            quotingThen = input.perMsf;
            if (save) {
              yield* saveBook(
                {
                  code: yield* freeBookCode(input.supplierCode),
                  name,
                  supplierCode: board.supplierCode,
                  currency: board.currency ?? "CAD",
                  body: withQuotedBoard(emptyPriceBookBody(), board),
                },
                actor,
              ).pipe(Effect.catchTag("UnknownReference", Effect.die));
            }
          }

          // What purchasing orders at: its own prices for the grade, else the price list.
          const ownBands = (own?.bands ?? []).flatMap((b) =>
            b.pricePerMsf === null ? [] : [{ ...b, pricePerMsf: b.pricePerMsf }],
          );
          const fromBook = ownBands.length === 0 && book !== undefined && quotingThen !== null;
          const bands = fromBook ? [] : withBandPrice(ownBands, input.ft2, input.perMsf);
          if (save) {
            yield* estimating
              .upsertSupplierMaterial({
                materialId: input.materialId,
                supplierCode: input.supplierCode as AddBoardInput["supplierCode"],
                active: true,
                ...(fromBook ? {} : { bands, reason: input.reason }),
              })
              .pipe(Effect.catchTag(["NotFound", "UnknownReference"], Effect.die));
          }
          const band = ownBands[bandOf(ownBands, input.ft2)];
          return {
            orders: fromBook
              ? `orders of ${tierText}`
              : band && ownBands.length > 1
                ? band.toFt2 >= ANY_ORDER_FT2
                  ? `orders over ${ft2Text(band.fromFt2)} sq ft`
                  : `orders of ${ft2Text(band.fromFt2)} to ${ft2Text(band.toFt2)} sq ft`
                : "",
            buyingNow: fromBook ? quotingNow : bandPrice(ownBands, input.ft2),
            buyingThen: fromBook ? quotingThen : input.perMsf,
            quotingNow,
            quotingThen,
            note: notes.join(" "),
          } satisfies KeptBoardPrice;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      return BoardList.of({ add, keepAnswer });
    }),
  );
}
