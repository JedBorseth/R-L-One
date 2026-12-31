/**
 * What an order's deposits take off an invoice (docs/departures.md, "Deposits"), so the server
 * and the new invoice form's preview come to the same amount. Amounts are in cents.
 */

interface Money {
  readonly goods: number;
  readonly tax: number;
}

/**
 * How much of a deposit an order's lines on an invoice can take: what is left of it, up to the
 * goods, and never so much with its tax that they would come to less than nothing (a taxed
 * deposit on goods that are not).
 */
export const depositShare = (
  left: Money,
  room: { readonly goods: number; readonly total: number },
  most: number = left.goods,
): Money => {
  if (left.goods <= 0) return { goods: 0, tax: 0 };
  const taxOn = (goods: number) =>
    goods === left.goods ? left.tax : Math.round((left.tax * goods) / left.goods);
  let goods = Math.min(left.goods, room.goods, most);
  if (goods + taxOn(goods) > room.total) {
    goods = Math.floor((room.total * left.goods) / (left.goods + left.tax));
  }
  if (goods <= 0) return { goods: 0, tax: 0 };
  return { goods, tax: Math.min(taxOn(goods), room.total - goods) };
};

/** What each deposit takes off an invoice of one order that comes to `billed`, oldest first. */
export const depositsOff = <D extends Money>(
  deposits: ReadonlyArray<D>,
  billed: Money,
): ReadonlyArray<{ readonly deposit: D } & Money> => {
  const room = { goods: billed.goods, total: billed.goods + billed.tax };
  const taken: Array<{ readonly deposit: D } & Money> = [];
  for (const deposit of deposits) {
    const share = depositShare(deposit, room);
    if (share.goods === 0) continue;
    room.goods -= share.goods;
    room.total -= share.goods + share.tax;
    taken.push({ deposit, ...share });
  }
  return taken;
};
