/**
 * Every row of a list the server sends a page at a time by offset: pages are asked for until
 * one comes back short. A row that moved to a later page while the pages came is listed once,
 * where it was first seen, with its latest values.
 */
export const allPages = async <Row>(
  fetchPage: (offset: number) => Promise<ReadonlyArray<Row>>,
  pageSize: number,
  rowKey: (row: Row) => string,
): Promise<ReadonlyArray<Row>> => {
  const rows = new Map<string, Row>();
  for (let offset = 0; ; offset += pageSize) {
    const page = await fetchPage(offset);
    for (const row of page) rows.set(rowKey(row), row);
    if (page.length < pageSize) break;
  }
  return [...rows.values()];
};
