/** The one rule of the order figures and the lists they open, so both show the same orders. */
export const orderTaken = (so = "so") => `${so}.status <> 'cancelled'`;
