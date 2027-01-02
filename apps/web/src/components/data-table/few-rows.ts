/** So many rows for each size: what is asked for is only nearly what is taken. */
const EACH = 2;

/**
 * The rows that decide how wide a table's columns are. Each row gives its sizes by name (a column,
 * and a way to measure it), and the rows with the largest of each are picked: every other row fits
 * in the room those take.
 */
export const fewRows = (
  rows: ReadonlyArray<ReadonlyMap<string, number>>,
): ReadonlyArray<number> => {
  const bySize = new Map<string, Array<{ readonly at: number; readonly size: number }>>();
  rows.forEach((row, at) => {
    for (const [name, size] of row) {
      if (size > 0) {
        const sizes = bySize.get(name) ?? [];
        sizes.push({ at, size });
        bySize.set(name, sizes);
      }
    }
  });
  const largest = [...bySize.values()].flatMap((sizes) =>
    sizes.toSorted((a, b) => b.size - a.size || a.at - b.at).slice(0, EACH),
  );
  return [...new Set(largest.map(({ at }) => at))].toSorted((a, b) => a - b);
};
