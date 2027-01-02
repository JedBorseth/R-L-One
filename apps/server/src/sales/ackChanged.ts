/** Marked sent, and what it prints now (`order_ack_digest`) differs from what was sent. */
export const ACK_CHANGED = (alias: string) =>
  `(${alias}.ack_sent_at IS NOT NULL
    AND ${alias}.ack_sent_digest IS DISTINCT FROM order_ack_digest(${alias}.order_no))`;
