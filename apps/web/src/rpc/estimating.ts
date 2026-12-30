import { RlOneClient } from "@/rpc-client";

/**
 * Estimating master data: board grades with their supplier prices, and styles with their
 * standard route. Every query here registers `estimatingKey` and every mutation passes it, so
 * the grade list, the supplier prices (also on the supplier record) and the open style refresh
 * after a save.
 */
export const estimatingKey = "estimating";

export const materialsAtom = (query: {
  readonly search?: string;
  readonly fluteCode?: string;
  readonly includeInactive?: boolean;
}) => RlOneClient.query("listMaterials", query, { reactivityKeys: [estimatingKey] });

export const supplierMaterialsAtom = (query: {
  readonly materialId?: number;
  readonly supplierCode?: string;
  readonly includeInactive?: boolean;
}) => RlOneClient.query("listSupplierMaterials", query, { reactivityKeys: [estimatingKey] });

/** Who each grade is bought from first (Setup > Board grades > Preferred suppliers). */
export const boardSupplierRulesAtom = RlOneClient.query("listBoardSupplierRules", undefined, {
  reactivityKeys: [estimatingKey],
});
export const saveBoardSupplierRuleAtom = RlOneClient.mutation("saveBoardSupplierRule");
export const removeBoardSupplierRuleAtom = RlOneClient.mutation("removeBoardSupplierRule");

export const stylesAtom = (query: {
  readonly fluteCode?: string;
  readonly includeRetired?: boolean;
}) => RlOneClient.query("listStyles", query, { reactivityKeys: [estimatingKey] });

export const styleAtom = (id: number) =>
  RlOneClient.query("getStyle", { id }, { reactivityKeys: [estimatingKey] });

export const flutesAtom = RlOneClient.query("listFlutes", {});

/** Operation codes a route step can carry. */
export const operationCodesAtom = RlOneClient.query("listReferenceCodes", {
  kind: "operation_code",
  // Every code, not the first page of 100.
});

export const createMaterialAtom = RlOneClient.mutation("createMaterial");
export const updateMaterialAtom = RlOneClient.mutation("updateMaterial");
export const addStandardMaterialsAtom = RlOneClient.mutation("addStandardMaterials");
export const upsertSupplierMaterialAtom = RlOneClient.mutation("upsertSupplierMaterial");
export const deleteSupplierMaterialAtom = RlOneClient.mutation("deleteSupplierMaterial");

export const createStyleAtom = RlOneClient.mutation("createStyle");
export const updateStyleAtom = RlOneClient.mutation("updateStyle");
export const setStyleRouteAtom = RlOneClient.mutation("setStyleRoute");
export const cloneStyleAtom = RlOneClient.mutation("cloneStyle");
