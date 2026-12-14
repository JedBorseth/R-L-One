/**
 * The values of the contract's small literal unions, as plain arrays with no imports.
 *
 * The schemas in this package are built from these lists, and the web app's route search
 * parsers read them through `@rl-one/domain/literals`: those parsers ship in the entry chunk
 * every page loads, so they must not pull in Effect Schema or the rest of the contract.
 */

export const crmTaskStatuses = ["open", "completed", "all"] as const;

export const despatchStatuses = ["confirmed", "cancelled"] as const;

export const docketTypes = ["box", "laminated", "labour", "pad_die_cut", "partition"] as const;

export const machineCapabilities = [
  "die_cutter",
  "slotter",
  "slitter",
  "gluer",
  "stitcher",
  "printer",
  "case_maker",
  "assembler",
] as const;

export const purchaseOrderTypes = ["sundry", "board", "stocked_product", "back_to_back"] as const;

/** The `reference_codes.kind` values. Keep in step with the migration's CHECK list. */
export const referenceCodeKinds = [
  "rep",
  "sales_coordinator",
  "area",
  "classification",
  "market",
  "sector",
  "enquiry_source",
  "lapsed_reason",
  "lost_reason",
  "outcome",
  "delivery_code",
  "zone",
  "crm_task_type",
  "unit",
  "pallet_type",
  "currency",
  "tax_code",
  "operation_code",
  "cost_centre",
  "outside_process",
  "reason",
  "operator",
  "warehouse",
  "location",
  "standard_po_note",
  "charge_type",
  "downtime_reason",
  "waste_reason",
] as const;

export const salesOrderStatuses = ["open", "complete", "cancelled"] as const;

export const specSampleStatuses = ["pending", "approved", "rejected"] as const;

export const stockMovementTypes = [
  "goods_receipt",
  "production_receipt",
  "despatch_issue",
  "material_issue",
  "material_return",
  "adjustment",
  "transfer_out",
  "transfer_in",
  "supplier_return",
  "allocation",
] as const;

/**
 * `finished` = a spec version's part (created by sales orders); `board` = a sheet size;
 * `roll` = a roll of chipboard, stocked in pounds (unit LB) and bought by the ton.
 */
export const stockPartKinds = ["finished", "board", "other", "roll"] as const;

/** A tool still in use is good, worn or damaged; a retired one is kept for the record only. */
export const toolingConditions = ["good", "worn", "damaged", "retired"] as const;
