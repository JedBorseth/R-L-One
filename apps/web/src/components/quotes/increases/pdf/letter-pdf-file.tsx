import { renderPdf } from "@/components/pdf/kit/layout";
import { IncreaseLettersPdf } from "./letter-pdf";
import type { LettersPdfInput } from "./letter-pdf-data";
import { fitLetters, type LetterFit } from "./letter-pdf-fit";

/**
 * The letters in `input` as one PDF: every letter set by the page rule (letter-pdf-fit.tsx),
 * each starting a new page. The fonts must be registered first. Null when there is nothing to
 * print.
 */
export const lettersPdfFile = async (
  input: LettersPdfInput,
): Promise<{
  readonly blob: Blob;
  readonly pageCount: number;
  readonly fits: ReadonlyArray<LetterFit>;
} | null> => {
  if (input.letters.length === 0) return null;
  const letters = await fitLetters(input);
  const { blob, pages } = await renderPdf((onLayout) => (
    <IncreaseLettersPdf
      letters={letters}
      signedBy={input.signedBy}
      printedOn={input.printedOn}
      company={input.company}
      onLayout={onLayout}
    />
  ));
  return { blob, pageCount: pages.length, fits: letters.map((l) => l.fit) };
};
