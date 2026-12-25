/**
 * The groups that hold the first `limit` rows, each with the rows of it to draw (`drawn`). A
 * group keeps all its `rows`, for its heading and subtotal.
 */
export const firstRows = <K, T>(
  groups: ReadonlyArray<{ readonly key: K; readonly rows: ReadonlyArray<T> }>,
  limit: number,
) => {
  const shown: Array<{
    readonly key: K;
    readonly rows: ReadonlyArray<T>;
    readonly drawn: ReadonlyArray<T>;
  }> = [];
  let left = limit;
  for (const { key, rows } of groups) {
    if (left <= 0) break;
    shown.push({ key, rows, drawn: rows.slice(0, left) });
    left -= rows.length;
  }
  return shown;
};
