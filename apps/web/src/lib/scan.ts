/**
 * Barcode scanners that act as a keyboard: they type the code in a burst and press Enter.
 */

/** Longest gap between two keys of one scan. People type slower than this. */
const MAX_GAP_MS = 80;
const MIN_LENGTH = 4;

/**
 * Collects key presses and gives the scanned text when Enter ends a burst. Feed it every key
 * pressed outside a text field; a pause starts over, so stray keys never build up into a scan.
 * Autofill fires key presses that have no key: those count as nothing typed.
 */
export const scanBuffer = () => {
  let text = "";
  let last = 0;
  return (key: string | undefined, at: number): string | null => {
    const paused = at - last > MAX_GAP_MS;
    last = at;
    if (paused) text = "";
    if (key === "Enter") {
      const scanned = text.trim();
      text = "";
      return scanned.length >= MIN_LENGTH ? scanned : null;
    }
    if (key?.length === 1) text += key;
    return null;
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
