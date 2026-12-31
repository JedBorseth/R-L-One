import { type Permission, roleLabelsWith } from "@rl-one/domain/permissions";

/** "Purchasing, Warehouse / Shipping, Manager or Admin": the roles that hold any of these. */
export const whoCan = (...anyOf: ReadonlyArray<Permission>): string => {
  const labels = roleLabelsWith(...anyOf);
  return labels.length <= 1
    ? (labels[0] ?? "an admin")
    : `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}`;
};
