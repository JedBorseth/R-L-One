/**
 * Barcode scanners that act as a keyboard: they type the code in a burst and press Enter.
 */

/** Longest gap between two keys of one scan. People type slower than this. */
export const SCAN_GAP_MS = 80;
/** The same in a box, where a quick typist gets close to it. */
export const BOX_GAP_MS = 50;
/** A location's label can be this short. Nobody types two keys and Enter within the gaps above. */
const MIN_LENGTH = 2;

export interface Scan {
  readonly code: string;
  /** The longest pause between two of its keys, Enter included. */
  readonly widest: number;
}

/**
 * Tells a scan from typing by its timing: a burst of characters ended by Enter. Give it every key
 * pressed and when; a pause starts over, so stray keys never build up into a scan.
 */
export const scanBurst = () => {
  let text = "";
  let last = Number.NEGATIVE_INFINITY;
  let widest = 0;
  const reset = () => {
    text = "";
    widest = 0;
  };
  return {
    /** What was typed so far belongs to no scan. */
    reset,
    /** `began`: this key is the first of a burst. `scan`: it is the Enter that ends one. */
    key: (key: string, at: number): { readonly began: boolean; readonly scan: Scan | null } => {
      const typed = key.length === 1;
      if (!typed && key !== "Enter") {
        // A scanner holds Shift for its capitals.
        if (key !== "Shift") reset();
        return { began: false, scan: null };
      }
      const gap = at - last;
      last = at;
      if (gap > SCAN_GAP_MS) reset();
      if (typed) {
        const began = text === "";
        if (!began) widest = Math.max(widest, gap);
        text += key;
        return { began, scan: null };
      }
      const code = text.trim();
      const scan = code.length < MIN_LENGTH ? null : { code, widest: Math.max(widest, gap) };
      reset();
      return { began: false, scan };
    },
  };
};

/**
 * The job number in a scan of the job sheet's barcode, or typed by hand ("10001",
 * "Job 10001"); null when it is not one.
 */
export const parseJobNumber = (text: string): number | null => {
  const match = /^(?:JOB|WO)?\s*#?\s*(\d{4,9})$/i.exec(text.trim());
  return match ? Number(match[1]) : null;
};
