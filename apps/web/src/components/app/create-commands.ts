import { canCall, type Permission, type RpcName } from "@rl-one/domain";
import {
  BoxesIcon,
  CalculatorIcon,
  CalendarCheckIcon,
  ClipboardCheckIcon,
  CylinderIcon,
  DiamondIcon,
  FactoryIcon,
  FileMinusIcon,
  FlaskConicalIcon,
  type LucideIcon,
  PackageCheckIcon,
  ReceiptTextIcon,
  RulerIcon,
  ScissorsIcon,
  ShoppingCartIcon,
  SlidersHorizontalIcon,
  TrendingUpIcon,
  UserPlusIcon,
  WarehouseIcon,
} from "lucide-react";
import type { MenuEntry } from "./command-search";

/** The dialogs `create-dialogs.tsx` can open over any screen. */
export type CreateDialogId =
  | "spec"
  | "sample"
  | "customer"
  | "crm-task"
  | "purchase-order"
  | "roll-po"
  | "supplier"
  | "stock-job"
  | "manual-invoice"
  | "credit-on-account"
  | "part"
  | "adjust-stock"
  | "stocktake"
  | "customer-increase"
  | "supplier-increase"
  | "die"
  | "plate";

export interface CreateCommand extends MenuEntry {
  readonly icon: LucideIcon;
  /** What it ends up calling: left out of the menu for users who may not. */
  readonly rpc: RpcName;
  /** The page it goes to, or the dialog it opens over the current one. */
  readonly opens:
    | { readonly page: "/quotes/new" | "/orders/new" }
    | { readonly dialog: CreateDialogId };
  /** On a customer's page, it starts for that customer. */
  readonly takesCustomer?: true;
}

/**
 * What the ⌘K menu can start from anywhere, most used first. Each opens the same form as the
 * button on its own screen; a new screen with a "New …" button gets an entry here.
 */
export const createCommands: ReadonlyArray<CreateCommand> = [
  {
    title: "New quote",
    icon: CalculatorIcon,
    rpc: "createQuote",
    opens: { page: "/quotes/new" },
    takesCustomer: true,
    keywords: ["estimate"],
  },
  {
    title: "New sales order",
    icon: ShoppingCartIcon,
    rpc: "enterSalesOrder",
    opens: { page: "/orders/new" },
    takesCustomer: true,
    aliases: ["new order", "new so"],
  },
  {
    title: "New item",
    icon: RulerIcon,
    rpc: "createSpec",
    opens: { dialog: "spec" },
    takesCustomer: true,
    keywords: ["specification", "design"],
    aliases: ["new spec"],
  },
  {
    title: "New sample request",
    icon: FlaskConicalIcon,
    rpc: "createSpecSample",
    opens: { dialog: "sample" },
  },
  {
    title: "New customer",
    icon: UserPlusIcon,
    rpc: "createCustomer",
    opens: { dialog: "customer" },
    keywords: ["account", "prospect"],
  },
  {
    title: "New CRM task",
    icon: CalendarCheckIcon,
    rpc: "createCrmTask",
    opens: { dialog: "crm-task" },
    keywords: ["follow up"],
  },
  {
    title: "New purchase order",
    icon: PackageCheckIcon,
    rpc: "createPurchaseOrder",
    opens: { dialog: "purchase-order" },
    keywords: ["po"],
    aliases: ["po", "new po"],
  },
  {
    title: "New roll PO",
    icon: CylinderIcon,
    rpc: "createPurchaseOrder",
    opens: { dialog: "roll-po" },
    keywords: ["chipboard", "purchase order"],
  },
  {
    title: "New supplier",
    icon: BoxesIcon,
    rpc: "createSupplier",
    opens: { dialog: "supplier" },
    keywords: ["vendor", "outworker"],
  },
  {
    title: "New stock job",
    icon: FactoryIcon,
    rpc: "createStockWorksOrder",
    opens: { dialog: "stock-job" },
    keywords: ["works order"],
    aliases: ["new job"],
  },
  {
    title: "New manual invoice",
    icon: ReceiptTextIcon,
    rpc: "createManualInvoice",
    opens: { dialog: "manual-invoice" },
    aliases: ["new invoice"],
  },
  {
    title: "New credit on account",
    icon: FileMinusIcon,
    rpc: "createCreditOnAccount",
    opens: { dialog: "credit-on-account" },
    keywords: ["credit note", "goodwill", "old invoice"],
    aliases: ["new credit note"],
  },
  {
    title: "Adjust stock",
    icon: SlidersHorizontalIcon,
    rpc: "adjustStock",
    opens: { dialog: "adjust-stock" },
    keywords: ["stock adjustment", "remove", "write off", "correct stock", "damaged"],
  },
  {
    title: "New stock part",
    icon: WarehouseIcon,
    rpc: "createPart",
    opens: { dialog: "part" },
    aliases: ["new part"],
  },
  {
    title: "New stocktake",
    icon: ClipboardCheckIcon,
    rpc: "createStocktake",
    opens: { dialog: "stocktake" },
    keywords: ["stock take", "count"],
  },
  {
    title: "New customer price increase",
    icon: TrendingUpIcon,
    rpc: "savePriceIncrease",
    opens: { dialog: "customer-increase" },
  },
  {
    title: "New supplier price increase",
    icon: TrendingUpIcon,
    rpc: "savePriceIncrease",
    opens: { dialog: "supplier-increase" },
  },
  {
    title: "New die",
    icon: ScissorsIcon,
    rpc: "createTooling",
    opens: { dialog: "die" },
    keywords: ["forme", "tooling"],
  },
  {
    title: "New printing plate",
    icon: DiamondIcon,
    rpc: "createTooling",
    opens: { dialog: "plate" },
    keywords: ["stereo", "tooling"],
  },
];

/** The ones a user with `permissions` may use. */
export const allowedCreateCommands = (permissions: ReadonlyArray<Permission>) =>
  createCommands.filter((command) => canCall(permissions, command.rpc));
