import { type ScreenTab, ScreenTabs } from "@/components/app/screen-tabs";

const tabs = [
  { key: "book", label: "Order book", link: { to: "/po-lines" } },
  { key: "chase", label: "Chase list", link: { to: "/purchasing/chase" } },
] as const satisfies ReadonlyArray<ScreenTab>;

/** PO order book: every PO line, and the late or nearly due ones to chase. */
export const OrderBookTabs = ({ current }: { readonly current: (typeof tabs)[number]["key"] }) => (
  <ScreenTabs label="PO order book" tabs={tabs} current={current} />
);
