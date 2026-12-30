import { useAtomValue } from "@effect/atom-react";
import type { SpecDetail } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import type { RecordTab } from "@/components/app/record-tabs";
import { useAccess } from "@/lib/access";
import { recordTabCountsQuery } from "@/rpc/record-tabs";
import { SpecJobs } from "./spec-jobs";
import { SpecSamples } from "./spec-samples";

/**
 * The tabs of an item's lists: its order history, jobs and samples, over every version. Each
 * loads when it is opened; the counts come with the page's others (`countRecordTabs`). A list
 * the user may not see has no tab.
 */
export function useSpecListTabs(
  spec: SpecDetail,
  orderHistory: ReactNode,
): ReadonlyArray<RecordTab> {
  const { canCall } = useAccess();
  const result = useAtomValue(recordTabCountsQuery("spec", spec.specNo));
  const counts = AsyncResult.isSuccess(result) ? result.value.item : undefined;
  return [
    ...(canCall("pageOrderLines")
      ? [
          {
            value: "orders",
            label: "Order history",
            count: counts?.orderLines ?? undefined,
            content: orderHistory,
          },
        ]
      : []),
    ...(canCall("listWorksOrders")
      ? [
          {
            value: "jobs",
            label: "Jobs",
            count: counts?.jobs ?? undefined,
            content: <SpecJobs specNo={spec.specNo} />,
          },
        ]
      : []),
    ...(canCall("listSpecSamples")
      ? [
          {
            value: "samples",
            label: "Samples",
            count: counts?.samples ?? undefined,
            content: (
              <SpecSamples
                specNo={spec.specNo}
                versionNo={spec.versionNo}
                versions={spec.versions}
                archived={spec.archived}
              />
            ),
          },
        ]
      : []),
  ];
}
