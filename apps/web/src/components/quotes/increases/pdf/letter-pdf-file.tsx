import type { PriceIncreaseLetter } from "@rl-one/domain";
import { fitDocuments, shrinkFloor } from "@/components/pdf/kit/fit";
import { fitLines, type TableFit } from "@/components/pdf/kit/fit-table";
import { REM } from "@/components/pdf/kit/theme";
import { IncreaseLettersPdf } from "./letter-pdf";
import type { LettersPdfInput } from "./letter-pdf-data";

/** The smallest a letter is shrunk to stay on one page: its 9 pt table at 6.5 pt. */
export const MIN_SCALE = shrinkFloor(REM);

/**
 * The letters in `input` as one PDF, each from a new page, each set by the page rule for customer
 * documents (components/pdf/kit/fit-table.ts). The fonts must be registered first. Null when there
 * is nothing to print.
 */
export const lettersPdfFile = ({ letters, ...input }: LettersPdfInput) =>
  fitDocuments<PriceIncreaseLetter, TableFit>(
    letters,
    (pages, onLayout) => <IncreaseLettersPdf {...input} pages={pages} onLayout={onLayout} />,
    (trial, letter) => fitLines(trial, letter.items.length, MIN_SCALE),
  );
