import { codesQuery, type Payload, queriesOf, RlOneClient } from "@/rpc-client";

/**
 * Estimating master data: board grades with their supplier prices, and styles with their
 * standard route. Every query here registers `estimatingKey` and every mutation passes it, so
 * the grade list, the supplier prices (also on the supplier record) and the open style refresh
 * after a save.
 */
export const estimatingKey = "estimating";

const query = queriesOf(estimatingKey);

export const materialsAtom = (filter: Payload<"listMaterials">) => query("listMaterials", filter);

export const supplierMaterialsAtom = (filter: Payload<"listSupplierMaterials">) =>
  query("listSupplierMaterials", filter);

/** Who each grade is bought from first (Setup > Board grades > Preferred suppliers). */
export const boardSupplierRulesAtom = query("listBoardSupplierRules");
export const saveBoardSupplierRuleAtom = RlOneClient.mutation("saveBoardSupplierRule");
export const removeBoardSupplierRuleAtom = RlOneClient.mutation("removeBoardSupplierRule");

export const stylesAtom = (filter: Payload<"listStyles">) => query("listStyles", filter);

export const styleAtom = (id: number) => query("getStyle", { id });

export const flutesAtom = RlOneClient.query("listFlutes", {});

/** Operation codes a route step can carry. */
export const operationCodesAtom = codesQuery("operation_code");

export const createMaterialAtom = RlOneClient.mutation("createMaterial");
export const updateMaterialAtom = RlOneClient.mutation("updateMaterial");
export const addStandardMaterialsAtom = RlOneClient.mutation("addStandardMaterials");
export const upsertSupplierMaterialAtom = RlOneClient.mutation("upsertSupplierMaterial");
export const deleteSupplierMaterialAtom = RlOneClient.mutation("deleteSupplierMaterial");

export const createStyleAtom = RlOneClient.mutation("createStyle");
export const updateStyleAtom = RlOneClient.mutation("updateStyle");
export const setStyleRouteAtom = RlOneClient.mutation("setStyleRoute");
export const cloneStyleAtom = RlOneClient.mutation("cloneStyle");
