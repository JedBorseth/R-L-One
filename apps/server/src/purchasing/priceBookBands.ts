import type { QuotingSetup } from "@rl-one/domain";
import {
  type BookPriceBand,
  bookPriceBands,
  makeBoardPricer,
  stockSheetBoardSpec,
} from "@rl-one/domain/quoting";

/**
 * Price bands for a sheet from a supplier's linked price book (Setup > Board prices), for a grade
 * the supplier keeps no prices of its own for: one band per tier, in the book's currency. None
 * when the book does not sell the board.
 */
export const priceBookBands = (setup: QuotingSetup) => {
  const pricer = makeBoardPricer(setup.books, setup.settings);
  return (
    sheet: {
      readonly grade: string;
      readonly fluteCode: string | null;
      readonly width16ths: number;
      readonly length16ths: number;
    },
    bookCode: string,
  ): { readonly currency: string; readonly bands: ReadonlyArray<BookPriceBand> } => {
    const spec = stockSheetBoardSpec({
      grade: sheet.grade,
      fluteCode: sheet.fluteCode,
      sheetW: sheet.width16ths / 16,
      sheetL: sheet.length16ths / 16,
      bookCode,
    });
    return spec ? bookPriceBands(pricer, spec, bookCode) : { currency: "CAD", bands: [] };
  };
};

/** The active price book linked to supplier `su`, which prices a grade it has no bands for. */
export const PRICE_BOOK_CODE = `(SELECT pb.code FROM board_price_books pb
  WHERE pb.active AND pb.supplier_code = su.code ORDER BY pb.code LIMIT 1)`;
