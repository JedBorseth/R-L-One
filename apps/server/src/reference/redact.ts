import { ReferenceCode, type ReferenceCodeKind, type StaffUser } from "@rl-one/domain";

/**
 * The attributes of a code kind `user` may not see: a delivery code's, zone's or charge
 * item's price is a selling price (`prices.view`); a classification's target margins and a cost centre's costing
 * percentages need `costs.view`; what a rep is paid needs `invoices.issue`, as the sales by rep
 * report does.
 */
export const hiddenAttributes = (
  user: StaffUser,
  kind: ReferenceCodeKind,
): ReadonlyArray<string> => {
  switch (kind) {
    case "delivery_code":
    case "zone":
    case "charge_type":
      return user.can("prices.view") ? [] : ["price"];
    case "classification":
      return user.can("costs.view") ? [] : ["marginFromPct", "marginToPct"];
    case "cost_centre":
      return user.can("costs.view") ? [] : ["materialPct", "overheadPct", "subcontractPct"];
    case "rep":
      return user.can("invoices.issue") ? [] : ["commissionPct"];
    default:
      return [];
  }
};

/** A code with the attributes `user` may not see left out. */
export const redactReferenceCode = (user: StaffUser, code: ReferenceCode): ReferenceCode => {
  const hidden = hiddenAttributes(user, code.kind);
  if (hidden.length === 0 || !hidden.some((key) => key in code.attributes)) return code;
  const attributes = Object.fromEntries(
    Object.entries(code.attributes).filter(([key]) => !hidden.includes(key)),
  );
  return new ReferenceCode({ ...code, attributes });
};

/**
 * Attributes to store when `user` sends `next`: the ones they may not see keep their
 * `stored` value, since they were never shown them to send back.
 */
export const keepHiddenAttributes = (
  user: StaffUser,
  kind: ReferenceCodeKind,
  next: { readonly [key: string]: unknown },
  stored: { readonly [key: string]: unknown } | undefined,
): { readonly [key: string]: unknown } => {
  const hidden = hiddenAttributes(user, kind);
  if (hidden.length === 0) return next;
  const out: Record<string, unknown> = Object.fromEntries(
    Object.entries(next).filter(([key]) => !hidden.includes(key)),
  );
  for (const key of hidden) if (stored !== undefined && key in stored) out[key] = stored[key];
  return out;
};
