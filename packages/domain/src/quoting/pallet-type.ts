/**
 * The pallet type (Setup > Codes) a quote's pallet is: Pallets to order counts the empty
 * pallets a job needs by its item's pallet type, so a converted item takes one.
 */

export interface PalletTypeCode {
  readonly code: string;
  readonly description: string;
}

interface PalletWords {
  /** The two sides, inches, shorter first. */
  readonly sides: readonly [number, number];
  /** What else is said: "heat treated", "chep". */
  readonly words: ReadonlySet<string>;
}

const SIZE = /(\d+(?:\.\d+)?)\s*(?:in|")?\s*[x×]\s*(\d+(?:\.\d+)?)\s*(?:in\b|")?/i;

const read = (text: string): PalletWords | null => {
  const m = SIZE.exec(text);
  if (m === null) return null;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (!(a > 0 && b > 0)) return null;
  const words = text
    .replace(m[0], " ")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== "" && w !== "pallet" && w !== "pallets" && w !== "standard");
  return { sides: a <= b ? [a, b] : [b, a], words: new Set(words) };
};

/** True when `text` names a pallet size ("40 × 48"). */
export const saysPalletSize = (text: string): boolean => read(text) !== null;

/**
 * The type whose description (or code) has the same two sides as `size`, either way round.
 * Of several, the one whose other words are closest ("48 × 48 heat treated"); null for none.
 */
export const palletTypeOfSize = (
  size: string,
  types: ReadonlyArray<PalletTypeCode>,
): string | null => {
  const wanted = read(size);
  if (wanted === null) return null;
  let best: { readonly code: string; readonly off: number } | null = null;
  for (const t of types) {
    const has = read(t.description) ?? read(t.code);
    if (has === null) continue;
    if (has.sides[0] !== wanted.sides[0] || has.sides[1] !== wanted.sides[1]) continue;
    const off =
      [...wanted.words].filter((w) => !has.words.has(w)).length +
      [...has.words].filter((w) => !wanted.words.has(w)).length;
    if (best === null || off < best.off) best = { code: t.code, off };
  }
  return best?.code ?? null;
};
