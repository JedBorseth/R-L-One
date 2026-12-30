import { TaxCodeAttributes } from "@rl-one/domain";
import { CONFIRM, type McpTool, PAGE, readTool, writeTool } from "../tool.ts";

/** Code tables and tax codes. */
export const SETUP_TOOLS: ReadonlyArray<McpTool> = [
  readTool("listReferenceCodes", {
    title: "List a code table",
    description:
      "The codes of one code table (kind), in sort order: code, description, kind-specific " +
      "attributes, active. Kinds include tax_code, rep, unit, currency, " +
      "delivery_code, zone, pallet_type, warehouse, location, reason, waste_reason, " +
      "downtime_reason, lost_reason, charge_type (charge items: income account, price, unit and tax " +
      "code), supplier_charge (what suppliers bill besides goods, with its expense " +
      "account), income_account (the accounts invoice lines are charged to; isDefault marks the " +
      "default), crm_task_type, ink (stock inks) and outcome (what came of a customer contact). Retired codes are left out unless " +
      "includeInactive is true.",
    defaults: { limit: PAGE },
  }),
  writeTool("upsertReferenceCode", {
    name: "saveTaxCode",
    title: "Add or change a tax code",
    description:
      "Adds a sales or purchase tax code, or changes one (by its code, e.g. GST, GSTPST, EXEMPT). " +
      "attributes.ratePct is the total rate in percent (5 = 5%). A combined tax lists up to 3 " +
      "components ({name, ratePct, registrationNo}) whose rates add up to ratePct; invoices " +
      "print each on its own line. attributes replaces all the code's attributes, so send every " +
      "one each time: read the code first with listReferenceCodes (kind tax_code). " +
      "Omitted description and sortOrder keep their values." +
      CONFIRM,
    fixed: { kind: "tax_code" },
    fields: { attributes: TaxCodeAttributes },
    destructive: true,
    idempotent: true,
  }),
  writeTool("setReferenceCodeActive", {
    title: "Retire or restore a code",
    description:
      "Retires a code (active false) so it is no longer offered, or restores it (active true), " +
      "in any code table (kind, as listReferenceCodes takes). Codes are never deleted; records " +
      "already using a retired code keep it." +
      CONFIRM,
    destructive: true,
    idempotent: true,
  }),
];
