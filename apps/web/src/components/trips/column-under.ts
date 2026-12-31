interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/** How far past a column's side still counts as it: the gaps between them, and the screen's edge. */
const REACH = 40;

/**
 * The column a card is held under: the days end at different heights, so below a short or empty
 * one there is nothing to be over. Without a target there the board stops sliding (dnd-kit
 * scrolls what the target sits in), and a card let go there goes nowhere. The nearest column
 * sideways, then the one that ends closest above the pointer: a day rather than a trip in it.
 */
export const columnUnder = <C extends { readonly box: Box }>(
  point: { readonly x: number; readonly y: number },
  columns: ReadonlyArray<C>,
): C | undefined => {
  const near = columns.flatMap((column) => {
    const { left, right, top, bottom } = column.box;
    const aside = Math.max(left - point.x, point.x - right, 0);
    if (point.y < top || aside > REACH) return [];
    return [{ column, aside, above: Math.max(point.y - bottom, 0) }];
  });
  near.sort((a, b) => a.aside - b.aside || a.above - b.above);
  return near[0]?.column;
};
