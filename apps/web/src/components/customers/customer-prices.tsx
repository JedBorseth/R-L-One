import type { CustomerCode } from "@rl-one/domain";
import { Panel } from "@/components/app/page";
import { PagedView } from "@/components/paged-view";
import {
  CustomerPriceHistoryTable,
  CustomerPriceTable,
} from "@/components/prices/customer-price-table";
import { customerPriceHistoryList, customerPricesList } from "@/rpc/customer-prices";

/** The customer's price lists, live or not, and their latest price changes. */
export function CustomerPrices({ code }: { readonly code: CustomerCode }) {
  const prices = customerPricesList({ customerCode: code, includeInactive: true });
  const history = customerPriceHistoryList({ customerCode: code });
  return (
    <div className="grid gap-6">
      <Panel title="Price lists" description="Price bands for each of this customer's parts">
        <PagedView query={prices} noun="price lists" auto={false}>
          {(rows) => <CustomerPriceTable rows={rows} showCustomer={false} />}
        </PagedView>
      </Panel>
      <Panel title="Recent price changes">
        <PagedView query={history} noun="changes">
          {(rows) => <CustomerPriceHistoryTable rows={rows} showCustomer={false} />}
        </PagedView>
      </Panel>
    </div>
  );
}
