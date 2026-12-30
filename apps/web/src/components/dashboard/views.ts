import type { DashboardId as DomainDashboardId, Role, WorkQueues } from "@rl-one/domain";

/**
 * The home page each role gets (docs/auth.md, "Dashboards"). Every dashboard is built from
 * the same panels; each picks the ones that member of staff acts on, and the queues in its
 * "Waiting on you". Permissions still decide what each panel shows: a dashboard only chooses
 * what is worth putting first.
 *
 * Imports only types, so the route's `validateSearch` (which ships in the entry chunk) can
 * use `DASHBOARD_IDS`.
 */
export const DASHBOARD_IDS = [
  "overview",
  "sales",
  "estimating",
  "production",
  "shopfloor",
  "purchasing",
  "accounts",
] as const satisfies ReadonlyArray<DomainDashboardId>; // `setMyDashboard` keys layouts by these.
export type DashboardId = (typeof DASHBOARD_IDS)[number];

/**
 * Every panel a dashboard can show, in the order "Customize" lists them. Ids are stored in
 * each person's layout (`StaffPreferences.dashboards`): rename one and saved layouts lose it.
 */
export const PANEL_IDS = [
  "queues",
  "shortcuts",
  "morning",
  "myOrders",
  "followedOrders",
  "quoteFollowUps",
  "readyToSend",
  "leadTimes",
  "quoteFigures",
  "late",
  "ordersTaken",
  "headline",
  "netSales",
  "topCustomers",
  "orderIntake",
  "productionLoad",
  "attention",
  "recentOrders",
  "lowStock",
  "onStop",
  "accountingPeriod",
  "orderStages",
  "supplierOnTime",
  "printBoardOrders",
  "boardDecisionsSentBack",
  "atRisk",
] as const;
export type PanelId = (typeof PANEL_IDS)[number];

export const isPanelId = (id: string): id is PanelId =>
  (PANEL_IDS as ReadonlyArray<string>).includes(id);

export interface DashboardDefinition {
  /** The tab's label. */
  readonly label: string;
  /** The line under the greeting. */
  readonly description: string;
  /** The queues in "Waiting on you", in the order the work meets them. */
  readonly queues: ReadonlyArray<keyof WorkQueues>;
  /** The panels it shows until someone arranges their own ("Reset to default"), in order. */
  readonly panels: ReadonlyArray<PanelId>;
}

/** Every hand-off from quote to invoice, in the order a job meets them. */
const HAND_OFFS: ReadonlyArray<keyof WorkQueues> = [
  "customerRequests",
  "quoteRequestsToPrice",
  "quoteRequestsLate",
  "quotesToApprove",
  "quotesToConvert",
  "specsToApprove",
  "ordersToAcknowledge",
  "boardDecisionsAwaiting",
  "boardDecisionsReturned",
  "boardDecisionsToProcess",
  "jobsNeedingBoard",
  "boughtInToOrder",
  "toolingToOrder",
  "toolingToRepair",
  "latePurchaseOrderLines",
  "boardToIssue",
  "jobsToBookToStock",
  "ordersToPrepay",
  "linesReadyToShip",
  "pickupsWaiting",
  "despatchesMissingProof",
  "deliveriesWithProblem",
  "returnsToCredit",
];

export const DASHBOARDS: Record<DashboardId, DashboardDefinition> = {
  overview: {
    label: "Overview",
    description: "Here's how the plant and the order book look today.",
    queues: ["floorProblemsOpen", ...HAND_OFFS],
    panels: [
      "queues",
      "boardDecisionsSentBack",
      "printBoardOrders",
      "morning",
      "orderStages",
      "supplierOnTime",
      "late",
      "atRisk",
      "ordersTaken",
      "headline",
      "netSales",
      "topCustomers",
      "orderIntake",
      "productionLoad",
      "attention",
      "recentOrders",
    ],
  },
  sales: {
    label: "Sales",
    description: "Your follow-ups, the orders to confirm and what customers are waiting for.",
    queues: [
      "customerRequests",
      "quoteRequestsLate",
      "myCrmTasksDue",
      "quotesAwaitingReply",
      "quotesToApprove",
      "quotesToConvert",
      "specsToApprove",
      "ordersToAcknowledge",
      "boardDecisionsReturned",
      "pickupsWaiting",
      "deliveriesWithProblem",
    ],
    panels: [
      "queues",
      "boardDecisionsSentBack",
      "myOrders",
      "followedOrders",
      "quoteFollowUps",
      "readyToSend",
      "quoteFigures",
      "ordersTaken",
      "late",
      "atRisk",
      "leadTimes",
      "orderIntake",
      "attention",
      "recentOrders",
    ],
  },
  estimating: {
    label: "Quoting",
    description: "Quotes and items waiting on you, and how the pipeline looks.",
    queues: [
      "quotesToApprove",
      "quotesToConvert",
      "quoteRequestsToPrice",
      "quoteRequestsLate",
      "customerRequests",
      "specsToApprove",
      "samplesToMake",
      "samplesToSend",
      "samplesAwaitingReply",
      "quotesAwaitingReply",
    ],
    panels: ["queues", "quoteFigures", "ordersTaken", "orderIntake", "recentOrders"],
  },
  production: {
    label: "Production",
    description: "What's behind, what's coming up and how the machines did this week.",
    queues: [
      "floorProblemsOpen",
      "planArrears",
      "jobsWithoutRoute",
      "boardDecisionsAwaiting",
      "jobsNeedingBoard",
      "toolingToRepair",
      "boardToIssue",
      "jobsToBookToStock",
      "linesReadyToShip",
    ],
    panels: [
      "queues",
      "atRisk",
      "morning",
      "orderStages",
      "late",
      "productionLoad",
      "lowStock",
      "attention",
    ],
  },
  shopfloor: {
    label: "Shop floor",
    description: "The jobs behind, the board to issue and the work booked to stock.",
    queues: ["floorProblemsOpen", "boardToIssue", "jobsToBookToStock"],
    panels: ["shortcuts", "queues", "late", "productionLoad", "morning"],
  },
  purchasing: {
    label: "Purchasing",
    description: "Board and parts to order, goods due in and what's ready to go out.",
    queues: [
      "floorProblemsOpen",
      "boardDecisionsAwaiting",
      "boardDecisionsToProcess",
      "boardDecisionsReturned",
      "jobsNeedingBoard",
      "stockBoardToReorder",
      "rollStockToOrder",
      "inkToOrder",
      "inkBelowMinimum",
      "stockBoardOrdersToPrint",
      "jobBoardOrdersToPrint",
      "boughtInToOrder",
      "toolingToOrder",
      "toolingPosNotSent",
      "toolingToRepair",
      "sundryPosNotSent",
      "goodsDueToday",
      "boardToIssue",
      "latePurchaseOrderLines",
      "supplierFollowUps",
      "linesReadyToShip",
      "tripsToday",
      "pickupsWaiting",
      "despatchesMissingProof",
      "deliveriesWithProblem",
    ],
    panels: [
      "queues",
      "boardDecisionsSentBack",
      "printBoardOrders",
      "supplierOnTime",
      "lowStock",
      "late",
      "productionLoad",
      "attention",
    ],
  },
  accounts: {
    label: "Accounts",
    description: "Invoices to issue and post, the period you're in and who's on stop.",
    queues: [
      "invoicesToIssue",
      "ordersToPrepay",
      "deliveriesWithProblem",
      "returnsToCredit",
      "palletsToCredit",
      "invoicesToPost",
      "billedNotShipped",
      "supplierInvoicesToPost",
    ],
    panels: ["queues", "headline", "accountingPeriod", "onStop", "netSales", "topCustomers"],
  },
};

/**
 * The dashboard each role opens on. A driver's home is driver mode and an outside designer's is
 * the design requests, so they have none.
 */
export const ROLE_DASHBOARD: Record<Role, DashboardId | null> = {
  admin: "overview",
  manager: "overview",
  readonly: "overview",
  sales: "sales",
  // The order desk takes a job from order to invoice, so it watches every hand-off.
  orderdesk: "overview",
  estimating: "estimating",
  production: "production",
  shopfloor: "shopfloor",
  purchasing: "purchasing",
  // Goods in and what is ready to go out are on the purchasing dashboard.
  warehouse: "purchasing",
  accounts: "accounts",
  driver: null,
  designer: null,
};

/**
 * The dashboards a member of staff can switch between, the one they open on first. Each role
 * they hold gives its own, in the order roles are listed (`ROLES`), so someone in Sales and
 * Production opens on Sales. Admins and managers see everything, so they can open any role's
 * dashboard, starting on the overview. While an admin previews a role they get exactly that
 * role's dashboard.
 */
export const dashboardsFor = (user: {
  readonly roles: ReadonlyArray<Role>;
  readonly previewRole?: Role | undefined;
}): ReadonlyArray<DashboardId> => {
  const roles = user.previewRole ? [user.previewRole] : user.roles;
  if (roles.includes("admin") || roles.includes("manager")) return DASHBOARD_IDS;
  const mine = new Set<DashboardId>();
  for (const role of roles) {
    const dashboard = ROLE_DASHBOARD[role];
    if (dashboard) mine.add(dashboard);
  }
  return mine.size === 0 ? ["overview"] : [...mine];
};

/** The dashboard to show: the one asked for if the user has it, else their first. */
export const pickDashboard = (
  available: ReadonlyArray<DashboardId>,
  requested: DashboardId | undefined,
): DashboardId =>
  requested && available.includes(requested) ? requested : (available[0] ?? "overview");
