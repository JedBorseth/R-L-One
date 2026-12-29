import { type ScreenTab, ScreenTabs } from "@/components/app/screen-tabs";

const tabs = [
  { key: "list", label: "All items", link: { to: "/specs" } },
  { key: "size", label: "By size", link: { to: "/specs/by-size" } },
] as const satisfies ReadonlyArray<ScreenTab>;

/** Items: the list, and the search for a box near a size. */
export const ItemTabs = ({ current }: { readonly current: (typeof tabs)[number]["key"] }) => (
  <ScreenTabs label="Items" tabs={tabs} current={current} />
);
