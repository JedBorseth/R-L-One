/** The rows of each key, in the order the keys first came. */
export const groupBy = <K, A>(rows: ReadonlyArray<A>, keyOf: (row: A) => K) => {
  const groups = new Map<K, Array<A>>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group === undefined) groups.set(key, [row]);
    else group.push(row);
  }
  return groups;
};
