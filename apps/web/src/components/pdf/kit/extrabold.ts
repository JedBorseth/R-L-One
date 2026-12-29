import { Font } from "@react-pdf/renderer";
import { INTER_CHARS, INTER_TNUM_CHARS, INTER_UPM } from "./inter-widths";
import { FONT } from "./theme";

/**
 * Inter at 800 (Tailwind's `font-extrabold`), for documents read from across the floor: pallet
 * labels and production tags set their big figures in it, as the web labels did. fonts.ts
 * registers 400 to 700 only; this adds the 800 cut to the same family, and its advance widths
 * (generated with fontkit from the same @fontsource/inter .woff, in the order of
 * `INTER_CHARS` and `INTER_TNUM_CHARS`) so a label can size its figures to their width.
 *
 * JetBrains Mono has no 800 cut in the app: a mono text at 800 resolves to the 700 file, as the
 * browser does.
 */

/** The 800 cut's file inside node_modules. */
export const PDF_EXTRABOLD_FILE = "@fontsource/inter/files/inter-latin-800-normal.woff";

let registered = false;

/**
 * Adds Inter 800 to the family registerPdfFonts set up, once. `src` as for registerPdfFonts:
 * a URL in the browser, a file path in Node.
 */
export const registerExtraBold = (src: (file: string) => string) => {
  if (registered) return;
  registered = true;
  Font.register({ family: FONT.sans, src: src(PDF_EXTRABOLD_FILE), fontWeight: 800 });
};

const PLAIN: ReadonlyArray<number> = [
  448, 734, 1201, 1342, 1352, 2108, 1399, 726, 783, 783, 1193, 1404, 722, 965, 722, 819, 1417, 904,
  1306, 1345, 1410, 1298, 1355, 1204, 1360, 1355, 722, 737, 1404, 1404, 1404, 1186, 2122, 1576,
  1361, 1523, 1480, 1249, 1199, 1541, 1533, 585, 1208, 1512, 1158, 1932, 1568, 1583, 1335, 1601,
  1356, 1352, 1386, 1489, 1576, 2168, 1559, 1540, 1390, 783, 819, 783, 1010, 992, 783, 1205, 1306,
  1219, 1306, 1230, 839, 1309, 1301, 580, 580, 1214, 580, 1899, 1301, 1268, 1306, 1306, 860, 1174,
  782, 1301, 1260, 1767, 1217, 1266, 1190, 996, 794, 996, 1404, 448, 734, 1219, 1331, 1590, 1185,
  751, 1164, 1301, 1872, 958, 1416, 1404, 1353, 867, 944, 1404, 957, 988, 783, 1322, 1223, 722, 826,
  707, 1009, 1416, 1768, 1833, 1915, 1186, 1576, 1576, 1576, 1576, 1576, 1576, 2119, 1523, 1249,
  1249, 1249, 1249, 585, 585, 585, 585, 1577, 1568, 1583, 1583, 1583, 1583, 1583, 1404, 1583, 1489,
  1489, 1489, 1489, 1540, 1398, 1381, 1205, 1205, 1205, 1205, 1205, 1205, 1858, 1219, 1230, 1230,
  1230, 1230, 580, 580, 580, 580, 1241, 1301, 1268, 1268, 1268, 1268, 1268, 1404, 1268, 1301, 1301,
  1301, 1301, 1266, 1306, 1266, 1024, 2048, 678, 678, 630, 1189, 1166, 1118, 897, 2167, 922, 922,
  1417, 1335, 1404,
];
const TNUM: ReadonlyArray<number> = [
  1322, 1322, 1322, 1322, 1322, 1322, 1322, 1322, 1322, 1322, 550, 800, 800, 1322, 1322, 550, 1322,
  550, 550, 550, 1322, 1322, 1322, 800, 800, 800, 800, 1322, 1322, 1322, 1322, 1322,
];

const plainIndex = new Map([...INTER_CHARS].map((ch, i) => [ch, i]));
const tnumIndex = new Map([...INTER_TNUM_CHARS].map((ch, i) => [ch, i]));

/**
 * How wide `text` sets in Inter 800 at `size` points, on one line, kerning left out (it runs
 * about 2% wide). `tnum` for tabular figures.
 */
export const measureExtraBold = (
  text: string,
  size: number,
  options: { readonly tnum?: boolean; readonly letterSpacing?: number } = {},
): number => {
  const chars = [...text];
  let units = 0;
  for (const ch of chars) {
    const t = options.tnum ? tnumIndex.get(ch) : undefined;
    if (t !== undefined) {
      units += TNUM[t] ?? 0;
      continue;
    }
    const i = plainIndex.get(ch);
    // A character the table lacks counts wide, so nothing set by it runs short.
    units += i === undefined ? 0.65 * INTER_UPM : (PLAIN[i] ?? 0);
  }
  return (units / INTER_UPM) * size + (options.letterSpacing ?? 0) * chars.length;
};
