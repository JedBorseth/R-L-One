import {
  Machine,
  type StaffUser,
  Style,
  StyleDetail,
  SupplierMaterial,
  SupplierMaterialPriceBand,
} from "@rl-one/domain";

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

/** The minimum job value is a selling price. */
export const redactStyle = <S extends Style | StyleDetail>(user: StaffUser, s: S): S => {
  if (user.can("prices.view")) return s;
  return (
    s instanceof StyleDetail
      ? new StyleDetail({ ...s, minJobValue: null })
      : new Style({ ...s, minJobValue: null })
  ) as S;
};

export const redactSupplierMaterial = (user: StaffUser, m: SupplierMaterial): SupplierMaterial =>
  user.can("costs.view")
    ? m
    : new SupplierMaterial({
        ...m,
        transportCost: null,
        bands: m.bands.map((b) => new SupplierMaterialPriceBand({ ...b, pricePerMsf: null })),
      });
