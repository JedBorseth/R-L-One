import {
  Machine,
  type StaffUser,
  Style,
  StyleDetail,
  SupplierMaterial,
  SupplierMaterialPriceBand,
} from "@rl-one/domain";

/**
 * What a member of staff may see of the estimating master data. Repos return everything;
 * the handlers pass their results through these.
 */

/** A machine's labour and overhead rates and minimum order charge need `costs.view`. */
export const redactMachine = (user: StaffUser, m: Machine): Machine =>
  user.can("costs.view")
    ? m
    : new Machine({
        ...m,
        labourRate: null,
        variableRate: null,
        fixedRate: null,
        minOrderPenalty: null,
      });

/** A style's minimum job value is a selling price: it needs `prices.view`. */
export const redactStyle = <S extends Style | StyleDetail>(user: StaffUser, s: S): S => {
  if (user.can("prices.view")) return s;
  return (
    s instanceof StyleDetail
      ? new StyleDetail({ ...s, minJobValue: null })
      : new Style({ ...s, minJobValue: null })
  ) as S;
};

/** A supplier's board prices and transport cost need `costs.view`. */
export const redactSupplierMaterial = (user: StaffUser, m: SupplierMaterial): SupplierMaterial =>
  user.can("costs.view")
    ? m
    : new SupplierMaterial({
        ...m,
        transportCost: null,
        bands: m.bands.map((b) => new SupplierMaterialPriceBand({ ...b, pricePerMsf: null })),
      });
