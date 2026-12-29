import { type ScreenTab, ScreenTabs } from "@/components/app/screen-tabs";

const tabs = [
  { key: "pallets", label: "Finished stock", link: { to: "/stock/pallets" } },
  { key: "locations", label: "By location", link: { to: "/stock/locations" } },
  {
    key: "customers",
    label: "Customer locations",
    link: { to: "/stock/customer-locations" },
  },
] as const satisfies ReadonlyArray<ScreenTab>;

/** Finished stock: pallet by pallet, added up by location, and at each customer's locations. */
export const FinishedStockTabs = ({
  current,
}: {
  readonly current: (typeof tabs)[number]["key"];
}) => <ScreenTabs label="Finished stock" tabs={tabs} current={current} />;
