/**
 * Text as the PDF fonts can set it. They hold the Latin cut of Inter and JetBrains Mono and
 * nothing else. react-pdf sets any other character in a built-in font of another height, as the
 * wrong letter, and the next line prints over it; a tab it drops, so cells pasted from Excel run
 * together. `renderPdf` passes every text of every document through here.
 */

/** What both fonts hold past plain ASCII. */
const HELD = new Set(
  "\u00a0¡¢£¤¥¦§¨©ª«¬®¯°±²³´µ¶·¸¹º»¼½¾¿ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖ×ØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõö÷øùúûüýþÿıŒœ–—‘’‚“”„•…′″‹›⁄€™↑↓−",
);

/** Characters people do type or paste, and how to write them with what the fonts hold. */
const WRITTEN: Readonly<Record<string, string>> = {
  Ł: "L",
  ł: "l",
  Đ: "D",
  đ: "d",
  "‐": "-",
  "‑": "-",
  "‒": "–",
  "―": "—",
  "⁃": "-",
  "≤": "<=",
  "≥": ">=",
  "≠": "not =",
  "≈": "~",
  "→": "->",
  "←": "<-",
  "↔": "<->",
  "∅": "Ø",
  "⌀": "Ø",
  "●": "•",
  "▪": "•",
  "◦": "•",
  "✓": "Yes",
  "✔": "Yes",
  "✗": "No",
  "✘": "No",
};

/** An emoji with what modifies it (skin tone, joiners, variation), flags included. */
const EMOJI =
  /(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Modifier})(?:\p{Emoji_Modifier}|\u200d|\ufe0f|\u20e3|\p{Extended_Pictographic}|\p{Regional_Indicator})*/gu;

const held = (char: string) => {
  const code = char.codePointAt(0)!;
  return char === "\n" || (code >= 0x20 && code < 0x7f) || HELD.has(char);
};

const write = (char: string): string => {
  if (held(char)) return char;
  const written = WRITTEN[char];
  if (written !== undefined) return written;
  // Every other width of space is a space.
  if (/\p{Zs}/u.test(char)) return " ";
  // What has no shape of its own: control and zero-width characters, accents left alone.
  if (/[\p{C}\p{M}]/u.test(char)) return "";
  // A letter without its accent, a full-width or ligature form in plain letters.
  const plain = [...char.normalize("NFKD")].filter(held).join("");
  // Anything else is marked, so the reader knows something stood there.
  return plain === "" ? "?" : plain;
};

/** `text` in characters the PDF fonts hold, with its tabs as spaces and its lines kept. */
export const printable = (text: string): string => {
  let plain = true;
  for (let i = 0; i < text.length && plain; i++) {
    const code = text.charCodeAt(i);
    plain = code === 0x0a || (code >= 0x20 && code < 0x7f);
  }
  if (plain) return text;
  return [
    ...text
      .normalize("NFC")
      .replace(/\r\n?|[\u2028\u2029\u0085\v\f]/g, "\n")
      .replace(/\t/g, " ")
      // The space after a dropped emoji goes with it.
      .replace(EMOJI, (found) => (HELD.has(found) || found in WRITTEN ? found : "\ufffe"))
      .replace(/(^|[ \n])(?:\ufffe ?)+/g, "$1"),
  ]
    .map(write)
    .join("");
};

/** What is read of react-pdf's tree before it is laid out. */
interface TreeNode {
  readonly type: string;
  value?: string;
  readonly children?: ReadonlyArray<TreeNode>;
}

/** Makes every text of a document `printable`, in place. */
export const makePrintable = (node: TreeNode): void => {
  if (node.type === "TEXT_INSTANCE" && typeof node.value === "string") {
    node.value = printable(node.value);
  }
  for (const child of node.children ?? []) makePrintable(child);
};
