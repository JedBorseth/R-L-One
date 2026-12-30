import * as Schema from "effect/Schema";

/**
 * What a member of staff may do. Permissions are fixed here; admins don't make new ones.
 * Each area has `view` (open its screens and read its records) and `edit` (create and
 * change them). The others are actions sensitive enough to hand out separately.
 *
 * `RpcPermissions.ts` names the permission every RPC needs, and the web app hides what a
 * user can't do. docs/auth.md describes the model.
 */
export const PERMISSIONS = [
  "sales.view",
  "sales.edit",
  "estimating.view",
  "estimating.edit",
  "orders.view",
  "orders.edit",
  "production.view",
  "production.edit",
  "production.book",
  "purchasing.view",
  "purchasing.edit",
  "purchasing.decide",
  "stock.view",
  "stock.edit",
  "stock.adjust",
  "despatch.view",
  "despatch.edit",
  "deliveries.drive",
  "invoicing.view",
  "invoicing.edit",
  "invoices.issue",
  "invoices.credit",
  "invoices.amend",
  "periods.close",
  "credit.override",
  "setup.view",
  "setup.edit",
  "prices.view",
  "prices.edit",
  "costs.view",
  "margins.view",
  "contacts.view",
  "quotes.approve",
  "users.manage",
] as const;

export const Permission = Schema.Literals(PERMISSIONS);
export type Permission = typeof Permission.Type;

/** Plain-English labels for the Users screen. */
export const PERMISSION_LABELS: Record<Permission, string> = {
  "sales.view": "View customers and CRM",
  "sales.edit": "Edit customers and CRM",
  "estimating.view": "View items, quotes and samples",
  "estimating.edit": "Edit items, quotes and samples",
  "orders.view": "View sales orders",
  "orders.edit": "Edit sales orders",
  "production.view": "View jobs and planning",
  "production.edit": "Edit jobs and planning",
  "production.book": "Book production",
  "purchasing.view": "View suppliers and purchase orders",
  "purchasing.edit": "Edit suppliers, purchase orders and goods in",
  "purchasing.decide": "Decide board sourcing: stock sheets or order, and from which supplier",
  "stock.view": "View stock",
  "stock.edit": "Edit stock parts, transfers and allocations",
  "stock.adjust": "Adjust stock quantities",
  "despatch.view": "View shipments",
  "despatch.edit": "Ship and cancel shipments",
  "deliveries.drive": "Driver mode: their own trips, and recording deliveries",
  "invoicing.view": "View invoices",
  "invoicing.edit": "Create manual invoices and correct pending ones",
  "invoices.issue": "Issue invoices and mark them posted",
  "invoices.credit": "Credit notes and voids",
  "invoices.amend":
    "Amend issued invoices (quantity, price, PO, tax, cost, date, notes), with a reason",
  "periods.close": "Maintain the accounting calendar and close periods",
  "credit.override": "Let one order or shipment through for an account on stop",
  "setup.view": "View setup tables",
  "setup.edit": "Edit setup tables",
  "prices.view": "See selling prices",
  "prices.edit": "Change customer prices and price increases",
  "costs.view": "See costs and supplier prices",
  "margins.view": "See the profit margins on quotes and items",
  "contacts.view": "See customer addresses, phone numbers, emails, contacts, terms and credit",
  "quotes.approve": "Approve or reject quotes",
  "users.manage": "Manage users and roles",
};

/**
 * The fixed roles an admin can give. A user can hold several; their permissions add up.
 * OrderlineBOX ticks 12 security groups per user and per program instead
 * (docs/departures.md, "Fixed roles, not security groups").
 */
export const ROLES = [
  "admin",
  "manager",
  "sales",
  "estimating",
  "production",
  "shopfloor",
  "purchasing",
  "accounts",
  "readonly",
  "driver",
] as const;

export const Role = Schema.Literals(ROLES);
export type Role = typeof Role.Type;

/**
 * Every area's `view`, and `contacts.view`. That one is the plant owner's rule that machine
 * operators never see a customer's contact details: they see its name and code (they label
 * skids) but not its addresses, phone numbers, emails, contact people, payment terms or
 * credit standing. Every role but Shop floor holds it.
 */
const views: ReadonlyArray<Permission> = PERMISSIONS.filter((p) => p.endsWith(".view")).filter(
  (p) => p !== "prices.view" && p !== "costs.view" && p !== "margins.view",
);

const all = (...except: ReadonlyArray<Permission>) =>
  PERMISSIONS.filter((p) => !except.includes(p));

export interface RoleDefinition {
  readonly label: string;
  readonly description: string;
  readonly permissions: ReadonlyArray<Permission>;
}

export const ROLE_DEFINITIONS: Record<Role, RoleDefinition> = {
  admin: {
    label: "Admin",
    description: "Everything, including users and roles.",
    permissions: all(),
  },
  manager: {
    label: "Manager",
    description: "Everything except managing users.",
    permissions: all("users.manage"),
  },
  sales: {
    label: "Sales / CSR",
    description: "Customers, CRM, items, quotes and orders. Sees selling prices and margins.",
    permissions: [
      ...views,
      "sales.edit",
      "estimating.edit",
      "orders.edit",
      "prices.view",
      "margins.view",
    ],
  },
  estimating: {
    label: "Quoting",
    description: "Items, quotes, samples and customer prices. Sees prices and costs.",
    permissions: [
      ...views,
      "estimating.edit",
      "prices.view",
      "prices.edit",
      "costs.view",
      "margins.view",
      "quotes.approve",
    ],
  },
  production: {
    label: "Production / Planning",
    description: "Jobs, planning, bookings and stock.",
    permissions: [...views, "production.edit", "production.book", "stock.edit"],
  },
  shopfloor: {
    label: "Shop floor",
    description:
      "Sees jobs, items and stock, and books production. No prices or customer contact details.",
    permissions: [
      "estimating.view",
      "orders.view",
      "production.view",
      "production.book",
      "stock.view",
      "despatch.view",
    ],
  },
  purchasing: {
    label: "Purchasing / Stores",
    description:
      "Suppliers, purchase orders, goods in and stock. Decides where a job's board comes from. Sees costs.",
    permissions: [
      ...views,
      "purchasing.edit",
      "purchasing.decide",
      "stock.edit",
      "stock.adjust",
      "despatch.edit",
      "costs.view",
    ],
  },
  accounts: {
    label: "Accounts",
    description:
      "Invoicing, credit notes, matching supplier invoices, posting, amending issued invoices, period end and credit overrides. Sees prices and costs.",
    permissions: [
      ...views,
      "invoicing.edit",
      "invoices.issue",
      "invoices.credit",
      "invoices.amend",
      "periods.close",
      "credit.override",
      "prices.view",
      "costs.view",
      "margins.view",
    ],
  },
  readonly: {
    label: "Read-only",
    description: "Can look at every area and change nothing. No prices or costs.",
    permissions: views,
  },
  driver: {
    label: "Driver",
    description:
      "Driver mode on a phone: their own trips, the customers' addresses and phone numbers, and recording deliveries. No prices.",
    permissions: ["deliveries.drive", "contacts.view"],
  },
};

/**
 * The roles that grant `permission`, by label, for telling someone who can do what they
 * can't: the narrower roles first, then Manager and Admin.
 */
export const roleLabelsWith = (permission: Permission): ReadonlyArray<string> => {
  const holders = ROLES.filter((role) => ROLE_DEFINITIONS[role].permissions.includes(permission));
  const broad = (role: Role) => role === "admin" || role === "manager";
  return [...holders.filter((role) => !broad(role)), ...holders.filter(broad).reverse()].map(
    (role) => ROLE_DEFINITIONS[role].label,
  );
};

/** Every permission the given roles grant, in catalogue order. */
export const permissionsFor = (roles: Iterable<Role>): ReadonlyArray<Permission> => {
  const granted = new Set<Permission>();
  for (const role of roles) for (const p of ROLE_DEFINITIONS[role].permissions) granted.add(p);
  return PERMISSIONS.filter((p) => granted.has(p));
};

/**
 * Whether a member of staff can use RL One: `active` with at least one role, `pending`
 * when they have signed in but no admin has given them a role yet, `disabled` when an
 * admin has turned their account off.
 */
/** `restricted`: outside the hours an admin allows them (Setup › Users and roles). */
export const AccessStatus = Schema.Literals(["active", "pending", "disabled", "restricted"]);
export type AccessStatus = typeof AccessStatus.Type;

/** Splits a comma- or whitespace-separated list of emails, lowercased. */
export const parseEmailList = (value: string | undefined): ReadonlyArray<string> =>
  (value ?? "")
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0);

/** What a member of staff may do right now, worked out from their stored roles. */
export interface ResolvedAccess {
  readonly status: AccessStatus;
  readonly roles: ReadonlyArray<Role>;
  readonly permissions: ReadonlyArray<Permission>;
  /** Set while an admin previews RL One as this role. */
  readonly previewRole?: Role;
  /** The hours a `restricted` user may use RL One, "07:00"–"17:00". */
  readonly accessHours?: { readonly from: string; readonly until: string };
}

const isRole = (value: unknown): value is Role =>
  typeof value === "string" && (ROLES as ReadonlyArray<string>).includes(value);

/**
 * A user's access from their stored roles and disabled flag. A disabled or pending user,
 * or one outside their access hours (`outsideHours`), has no permissions. An admin (`users.manage`) asking to preview a role gets that role's
 * permissions instead of their own; anyone else's preview request is ignored.
 */
export const resolveAccess = (input: {
  readonly roles: ReadonlyArray<string>;
  readonly disabled: boolean;
  readonly previewRole?: string | undefined;
  /** Set when the user's access hours don't include now. */
  readonly outsideHours?: { readonly from: string; readonly until: string } | undefined;
}): ResolvedAccess => {
  const roles = ROLES.filter((r) => input.roles.includes(r));
  if (input.disabled) return { status: "disabled", roles, permissions: [] };
  if (roles.length === 0) return { status: "pending", roles, permissions: [] };
  if (input.outsideHours) {
    return { status: "restricted", roles, permissions: [], accessHours: input.outsideHours };
  }
  const permissions = permissionsFor(roles);
  if (isRole(input.previewRole) && permissions.includes("users.manage")) {
    return {
      status: "active",
      roles,
      permissions: permissionsFor([input.previewRole]),
      previewRole: input.previewRole,
    };
  }
  return { status: "active", roles, permissions };
};
