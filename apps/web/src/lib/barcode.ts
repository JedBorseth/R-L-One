/**
 * Code 128 (set B) barcodes, drawn as SVG bars. Handheld scanners read Code 128 out of the
 * box, and set B covers the printable ASCII that pallet and job numbers use.
 */

/** Bar and space widths of symbols 0-106, in modules (each symbol is 11 wide, stop 13). */
const PATTERNS: ReadonlyArray<string> = (
  "212222 222122 222221 121223 121322 131222 122213 122312 132212 " +
  "221213 221312 231212 112232 122132 122231 113222 123122 123221 " +
  "223211 221132 221231 213212 223112 312131 311222 321122 321221 " +
  "312212 322112 322211 212123 212321 232121 111323 131123 131321 " +
  "112313 132113 132311 211313 231113 231311 112133 112331 132131 " +
  "113123 113321 133121 313121 211331 231131 213113 213311 213131 " +
  "311123 311321 331121 312113 312311 332111 314111 221411 431111 " +
  "111224 111422 121124 121421 141122 141221 112214 112412 122114 " +
  "122411 142112 142211 241211 221114 413111 241112 134111 111242 " +
  "121142 121241 114212 124112 124211 411212 421112 421211 212141 " +
  "214121 412121 111143 111341 131141 114113 114311 411113 411311 " +
  "113141 114131 311141 411131 211412 211214 211232 2331112"
).split(" ");

const START_B = 104;
const STOP = 106;

/** The symbol values of `text` in set B, with the start code, check symbol and stop. */
export const code128Symbols = (text: string): ReadonlyArray<number> => {
  const data = [...text].map((ch) => {
    const code = ch.charCodeAt(0);
    if (code < 32 || code > 126) throw new Error(`Code 128 B cannot encode ${JSON.stringify(ch)}`);
    return code - 32;
  });
  const check = data.reduce((sum, v, i) => sum + v * (i + 1), START_B) % 103;
  return [START_B, ...data, check, STOP];
};

/** Bar and space widths, alternating from a bar, for `text`. */
export const code128Widths = (text: string): ReadonlyArray<number> =>
  code128Symbols(text).flatMap((s) => [...(PATTERNS[s] ?? "")].map(Number));

/** Bars as [x, width] in modules, after a 10-module quiet zone; `total` includes both zones. */
export const code128Bars = (text: string) => {
  const quiet = 10;
  const bars: Array<readonly [number, number]> = [];
  let x = quiet;
  code128Widths(text).forEach((w, i) => {
    if (i % 2 === 0) bars.push([x, w]);
    x += w;
  });
  return { bars, total: x + quiet };
};

export const PATTERN_COUNT = PATTERNS.length;
export const patternWidth = (symbol: number) =>
  [...(PATTERNS[symbol] ?? "")].reduce((a, b) => a + Number(b), 0);
