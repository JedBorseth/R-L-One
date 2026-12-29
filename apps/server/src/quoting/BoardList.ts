import {
  type AddBoardInput,
  AddedBoard,
  AlreadyExists,
  UnknownReference,
  ValidationFailed,
  wallOfFlute,
} from "@rl-one/domain";
import {
  boardMaterialName,
  bookListsBoard,
  emptyPriceBookBody,
  isBoardMaterial,
  STOCK_FLUTES,
  withQuotedBoard,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { EstimatingRepo } from "../estimating/EstimatingRepo.ts";
import { PriceBookRepo } from "./PriceBookRepo.ts";

/** The last band of a price that is the same for every order size, ft². */
const ANY_AREA = 9_999_999;

const decodeSuppliers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ name: Schema.String, inactive: Schema.Boolean })),
);
const decodeCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String })),
);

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
            .pipe(Effect.catchTag(["NotFound", "AlreadyExists"], Effect.die));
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
            bands: [{ fromFt2: 0, toFt2: ANY_AREA, pricePerMsf: input.perMSF }],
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

      return BoardList.of({ add });
    }),
  );
}
