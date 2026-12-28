import { TO_ORDER_TAB_PERMISSIONS, toOrderTabs } from "@rl-one/domain/literals";
import type { LinkProps } from "@tanstack/react-router";

/**
 * The "To order" page's tabs (Trello card 117): each opens the screen that already did the job,
 * at its own address, so old links, pinned screens and dashboard tiles still land on the right
 * tab. No RPC client or component here: `/to-order` reads it to pick a tab before anything loads.
 */

export type ToOrderTab = (typeof toOrderTabs)[number];

export const toOrderTabLinks: Record<
  ToOrderTab,
  { readonly label: string; readonly link: LinkProps }
> = {
  board: { label: "Board", link: { to: "/board-to-order" } },
  stockSheets: { label: "Stock sheets", link: { to: "/stock/board", search: { reorder: true } } },
  rolls: { label: "Rolls", link: { to: "/stock/rolls-to-order" } },
  ink: { label: "Ink", link: { to: "/stock/ink-to-order" } },
  tooling: { label: "Tooling", link: { to: "/tooling/to-order" } },
  emptyPallets: { label: "Empty pallets", link: { to: "/to-order/empty-pallets" } },
  notSent: { label: "POs not sent", link: { to: "/to-order/not-sent" } },
};

/** The tabs someone holding `permissions` may open, in order. */
export const toOrderTabsFor = (permissions: ReadonlyArray<string>): ReadonlyArray<ToOrderTab> =>
  toOrderTabs.filter((tab) => permissions.includes(TO_ORDER_TAB_PERMISSIONS[tab]));
