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
  "quotes.view",
  "designs.view",
  "designs.edit",
  "designs.draw",
  "orders.view",
  "orders.edit",
  "production.view",
  "production.edit",
  "production.book",
  "tooling.view",
  "tooling.edit",
  "machines.edit",
  "purchasing.view",
  "purchasing.edit",
  "purchasing.decide",
  "goods.receive",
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
  "periods.reopen",
  "credit.override",
  "credit.edit",
  "setup.view",
  "setup.edit",
  "rates.edit",
  "prices.view",
  "prices.edit",
  "costs.view",
  "margins.view",
  "contacts.view",
  "quotes.approve",
  "company.tax",
  "users.manage",
] as const;

export const Permission = Schema.Literals(PERMISSIONS);
export type Permission = typeof Permission.Type;

/** Plain-English labels for the Users screen. */
export const PERMISSION_LABELS: Record<Permission, string> = {
  "sales.view": "View customers and CRM",
  "sales.edit": "Edit customers and CRM",
  "estimating.view": "View items and samples",
  "estimating.edit": "Edit items, quotes and samples",
  "quotes.view": "View quotes",
  "designs.view": "View design requests",
  "designs.edit": "Send and change design requests, and accept the drawings",
  "designs.draw": "Work on design requests: start them, ask about them, add drawings",
  "orders.view": "View sales orders",
  "orders.edit": "Edit sales orders",
  "production.view": "View jobs and planning",
  "production.edit": "Edit jobs and planning",
  "production.book": "Book production",
  "tooling.view": "View dies and printing plates",
  "tooling.edit": "Keep dies and printing plates, and add drawings to items",
  "machines.edit": "Edit machines, operators' sign-ins and the shop floor's settings",
  "purchasing.view": "View suppliers and purchase orders",
  "purchasing.edit": "Edit suppliers and purchase orders",
  "purchasing.decide": "Decide board sourcing: stock sheets or order, and from which supplier",
  "goods.receive": "Receive goods, and return them to the supplier",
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
  "periods.reopen": "Open the last closed accounting period again, with a reason",
  "credit.override":
    "Record payments made before shipping, and let one order or shipment through for an account on stop",
  "credit.edit":
    "Set a customer's credit status, orders paid before shipping, credit limit and payment terms",
  "setup.view": "View setup tables",
  "setup.edit": "Edit setup tables",
  "rates.edit": "Edit quoting rates, board prices, board and roll grades and supplier prices",
  "prices.view": "See selling prices",
  "prices.edit": "Change customer prices and price increases",
  "costs.view": "See costs and supplier prices",
  "margins.view": "See the profit margins on quotes and items",
  "contacts.view": "See customer addresses, phone numbers, emails, contacts, terms and credit",
  "quotes.approve": "Approve or reject quotes, and approve items",
  "company.tax": "Change the company's tax registration numbers, printed on invoices",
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
  "orderdesk",
  "estimating",
  "production",
  "shopfloor",
  "purchasing",
  "warehouse",
  "accounts",
  "readonly",
  "driver",
  "designer",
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
    description:
      "Everything except managing users, the company's own details and opening a closed accounting period.",
    permissions: all("users.manage", "company.tax", "periods.reopen"),
  },
  sales: {
    label: "Sales / CSR",
    description: "Customers, CRM, items, quotes and orders. Sees selling prices and margins.",
    permissions: [
      ...views,
      "sales.edit",
      "estimating.edit",
      "designs.edit",
      "orders.edit",
      "prices.view",
      "margins.view",
    ],
  },
  orderdesk: {
    label: "Order desk",
    description:
      "Everything an order passes through: customers, quotes, items, customer prices, orders, purchase orders, job paperwork, shipping and invoices. Sees prices and costs.",
    permissions: [
      ...views,
      "sales.edit",
      "estimating.edit",
      "designs.edit",
      "orders.edit",
      "production.edit",
      "tooling.edit",
      "purchasing.edit",
      "despatch.edit",
      "invoicing.edit",
      "invoices.issue",
      "prices.view",
      "prices.edit",
      "costs.view",
      "margins.view",
    ],
  },
  estimating: {
    label: "Quoting",
    description:
      "Items, quotes, samples, customers and customer prices, and the rates and board prices quotes are worked out from. Sees prices and costs.",
    permissions: [
      ...views,
      "sales.edit",
      "estimating.edit",
      "designs.edit",
      "rates.edit",
      "prices.view",
      "prices.edit",
      "costs.view",
      "margins.view",
      "quotes.approve",
    ],
  },
  production: {
    label: "Production / Planning",
    description:
      "Jobs, planning, bookings, machines, dies and plates, stock and its adjustments, and planning deliveries.",
    permissions: [
      ...views,
      "designs.edit",
      "production.edit",
      "production.book",
      "tooling.edit",
      "machines.edit",
      "stock.edit",
      "stock.adjust",
      "despatch.edit",
    ],
  },
  shopfloor: {
    label: "Shop floor",
    description:
      "Sees jobs, items and stock, and books production. No prices, quotes or customer contact details.",
    permissions: [
      "estimating.view",
      "orders.view",
      "production.view",
      "production.book",
      "tooling.view",
      "stock.view",
      "despatch.view",
    ],
  },
  purchasing: {
    label: "Purchasing",
    description:
      "Suppliers, purchase orders, goods in and stock. Decides where a job's board comes from. Sees costs.",
    permissions: [
      ...views,
      "purchasing.edit",
      "purchasing.decide",
      "goods.receive",
      "stock.edit",
      "stock.adjust",
      "costs.view",
    ],
  },
  warehouse: {
    label: "Warehouse / Shipping",
    description:
      "Receives goods, issues board to jobs, moves and counts stock, and ships: BOLs, trips and returns. No prices or costs.",
    permissions: [
      "estimating.view",
      "orders.view",
      "production.view",
      "tooling.view",
      "purchasing.view",
      "stock.view",
      "despatch.view",
      "contacts.view",
      "goods.receive",
      "stock.edit",
      "stock.adjust",
      "despatch.edit",
    ],
  },
  accounts: {
    label: "Accounts",
    description:
      "Invoicing, credit notes, matching supplier invoices, posting, amending issued invoices, period end and credit overrides. Keeps the company's tax registration numbers, and customers' accounts, with their credit status, limit and terms. Sees prices and costs.",
    permissions: [
      ...views,
      "sales.edit",
      "invoicing.edit",
      "invoices.issue",
      "invoices.credit",
      "invoices.amend",
      "periods.close",
      "credit.override",
      "credit.edit",
      "company.tax",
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
  designer: {
    label: "Outside designer",
    description:
      "For someone outside the company who draws for us: the design requests we send them, with their files and comments. Nothing else in RL One.",
    permissions: ["designs.view", "designs.draw"],
  },
};

/**
 * The roles someone outside the company may hold: the only ones an address that is not a
 * company address can be given (docs/auth.md, "People outside the company").
 */
export const OUTSIDE_ROLES: ReadonlyArray<Role> = ["designer"];

/** True when every one of `roles` may be held by someone outside the company. */
export const areOutsideRoles = (roles: ReadonlyArray<Role>): boolean =>
  roles.every((role) => OUTSIDE_ROLES.includes(role));

/**
 * True when `permissions` are an outside role's and no more: someone who sees one page of RL One
 * and none of what every member of staff may read (docs/auth.md, "People outside the company").
 */
export const isOutsideOnly = (permissions: ReadonlyArray<Permission>): boolean => {
  const outside = permissionsFor(OUTSIDE_ROLES);
  return permissions.length > 0 && permissions.every((p) => outside.includes(p));
};

/**
 * The roles that grant any of the permissions, by label, for telling someone who can do what they
 * can't: the narrower roles first, then Manager and Admin.
 */
export const roleLabelsWith = (...anyOf: ReadonlyArray<Permission>): ReadonlyArray<string> => {
  const holders = ROLES.filter((role) =>
    ROLE_DEFINITIONS[role].permissions.some((p) => anyOf.includes(p)),
  );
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
