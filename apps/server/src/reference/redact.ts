import { ReferenceCode, type ReferenceCodeKind, type StaffUser } from "@rl-one/domain";

/**
 * The attributes of a code kind `user` may not see: a delivery code's, zone's or charge
 * item's price is a selling price (`prices.view`); a classification's target margins and a cost centre's costing
 * percentages need `costs.view`; what a rep is paid needs `periods.close`, as the sales by rep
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
      return user.can("periods.close") ? [] : ["commissionPct"];
    default:
      return [];
  }
};

type Attributes = { readonly [key: string]: unknown };

const picked = (attributes: Attributes, wanted: (key: string) => boolean): Attributes =>
  Object.fromEntries(Object.entries(attributes).filter(([key]) => wanted(key)));

/** A code with the attributes `user` may not see left out. */
export const redactReferenceCode = (user: StaffUser, code: ReferenceCode): ReferenceCode => {
  const hidden = hiddenAttributes(user, code.kind);
  return hidden.length === 0
    ? code
    : new ReferenceCode({
        ...code,
        attributes: picked(code.attributes, (key) => !hidden.includes(key)),
      });
};

/**
 * Attributes to store when `user` sends `next`: the ones they may not see keep their
 * `stored` value, since they were never shown them to send back.
 */
export const keepHiddenAttributes = (
  user: StaffUser,
  kind: ReferenceCodeKind,
  next: Attributes,
  stored: Attributes = {},
): Attributes => {
  const hidden = hiddenAttributes(user, kind);
  return {
    ...picked(next, (key) => !hidden.includes(key)),
    ...picked(stored, (key) => hidden.includes(key)),
  };
};
