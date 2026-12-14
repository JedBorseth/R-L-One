import type { CustomerCode } from "@rl-one/domain";
import { Panel } from "@/components/app/page";
import {
  CustomerPriceHistoryTable,
  CustomerPriceTable,
} from "@/components/prices/customer-price-table";
import { QueryView } from "@/components/query-view";
import { customerPriceHistoryAtom, customerPricesAtom } from "@/rpc/customer-prices";

const LIMIT = 200;
const HISTORY_LIMIT = 20;

/** The customer's price lists, live or not, and their latest price changes. */
export function CustomerPrices({ code }: { readonly code: CustomerCode }) {
  const prices = customerPricesAtom({ customerCode: code, includeInactive: true, limit: LIMIT });
  const history = customerPriceHistoryAtom({ customerCode: code, limit: HISTORY_LIMIT });
  return (
    <div className="grid gap-6">
      <Panel title="Price lists" description="Price bands for each of this customer's parts">
        <QueryView atom={prices}>
          {(rows) => <CustomerPriceTable rows={rows} limit={LIMIT} showCustomer={false} />}
        </QueryView>
      </Panel>
      <Panel title="Recent price changes">
        <QueryView atom={history}>
          {(rows) => (
            <CustomerPriceHistoryTable rows={rows} limit={HISTORY_LIMIT} showCustomer={false} />
          )}
        </QueryView>
      </Panel>
    </div>
  );
}
