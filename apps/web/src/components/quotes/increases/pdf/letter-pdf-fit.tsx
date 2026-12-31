import type { PriceIncreaseLetter } from "@rl-one/domain";
import { fitOnePage, shrinkFloor, wellFilled } from "@/components/pdf/kit/fit";
import { type PageLayout, renderPdf } from "@/components/pdf/kit/layout";
import { IncreaseLettersPdf, LETTER_BASE, type LetterSetting, ONE_PAGE } from "./letter-pdf";
import type { LettersPdfInput } from "./letter-pdf-data";

/**
 * How each price increase letter is set, by the page rule for customer documents
 * (components/pdf/kit/fit.ts). A letter prints on one page whenever it can stay readable: at
 * full size when it fits; else with its gaps closed up; else closed up and shrunk just enough,
 * but never so far that its 9 pt price table prints under 6.5 pt. A short letter
 * (`SHORT_LETTER` prices or fewer) always stays on one page. One that still runs over prints
 * at full size over as many pages as it takes, every page well filled, the table's headings on
 * each, and the last few rows going over with the footnote and sign-off so those never stand
 * alone.
 */

/** The smallest a letter is shrunk to stay on one page: its 9 pt table at 6.5 pt. */
export const MIN_SCALE = shrinkFloor(LETTER_BASE);

/** A letter with this many prices or fewer is always one page. */
export const SHORT_LETTER = 10;

/** How many of the last rows go over with the sign-off, in the order they are tried. */
const CARRIES = [3, 4, 5, 6, 2, 1];

/** A letter set, with what fitting found. */
export interface LetterFit extends LetterSetting {
  /** How full each page is, 0 to 1. */
  readonly fills: ReadonlyArray<number>;
  /** Renders it took to find. */
  readonly tries: number;
}

/** How `letter` prints: see the top of this file. */
export const fitLetter = async (
  letter: PriceIncreaseLetter,
  { signedBy, printedOn, company }: Omit<LettersPdfInput, "letters">,
): Promise<LetterFit> => {
  let tries = 0;
  const seen = new Map<string, ReadonlyArray<PageLayout>>();
  const render = async (setting: LetterSetting) => {
    const key = JSON.stringify(setting);
    const known = seen.get(key);
    if (known) return known;
    tries += 1;
    const { pages } = await renderPdf((onLayout) => (
      <IncreaseLettersPdf
        letters={[{ letter, setting }]}
        signedBy={signedBy}
        printedOn={printedOn}
        company={company}
        onLayout={onLayout}
      />
    ));
    seen.set(key, pages);
    return pages;
  };
  const done = (setting: LetterSetting, pages: ReadonlyArray<PageLayout>): LetterFit => ({
    ...setting,
    fills: pages.map((p) => Math.round(p.fill * 100) / 100),
    tries,
  });

  const rows = letter.items.length;
  const one = await fitOnePage((fit) => render({ ...ONE_PAGE, ...fit }), {
    floor: MIN_SCALE,
    short: rows <= SHORT_LETTER,
  });
  if (one) {
    const setting = { ...ONE_PAGE, ...one };
    return done(setting, await render(setting));
  }

  // Full size over several pages.
  const paged = (carry: number, loose = false): LetterSetting => ({
    scale: 1,
    tight: false,
    paged: true,
    carry,
    loose,
  });
  let fallback: { setting: LetterSetting; pages: ReadonlyArray<PageLayout> } | null = null;
  for (const carry of CARRIES.filter((c) => c <= Math.max(rows, 1))) {
    const setting = paged(carry);
    const pages = await render(setting);
    if (pages.some((p) => p.overflow)) continue;
    if (wellFilled(pages)) return done(setting, pages);
    fallback ??= { setting, pages };
  }
  if (fallback) return done(fallback.setting, fallback.pages);
  const setting = paged(Math.min(3, rows), true);
  return done(setting, await render(setting));
};

/** Each letter of `input` with its setting, in order, for `IncreaseLettersPdf`'s `letters`. */
export const fitLetters = async (
  input: LettersPdfInput,
): Promise<
  ReadonlyArray<{
    readonly letter: PriceIncreaseLetter;
    readonly setting: LetterSetting;
    readonly fit: LetterFit;
  }>
> => {
  const out = [];
  // One at a time: each fit renders several times, and renders share react-pdf's font cache.
  for (const letter of input.letters) {
    const fit = await fitLetter(letter, input);
    const { fills: _, tries: __, ...setting } = fit;
    out.push({ letter, setting, fit });
  }
  return out;
};
