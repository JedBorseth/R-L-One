/** The largest number a record can have; the database holds no larger one. */
const MAX_RECORD_NO = 2_147_483_647;

/** A record's number in a page's address; NaN for one no record can have. */
export const recordNo = (text: string): number => {
  const no = Number(text);
  return no > MAX_RECORD_NO ? Number.NaN : no;
};
