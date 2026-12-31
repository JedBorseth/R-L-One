import type { DespatchDetail } from "@rl-one/domain";
import { JobsLeftOpen } from "@/components/production/job-left-open";

/** The jobs this BOL shipped the goods of from stock, still open: cancel them from here. */
export function BolJobsLeftOpen({ despatch }: { readonly despatch: DespatchDetail }) {
  if (despatch.status !== "confirmed") return null;
  const orderNos = [...new Set(despatch.lines.map((line) => line.orderNo))];
  return orderNos.map((orderNo) => (
    <JobsLeftOpen
      key={orderNo}
      orderNo={orderNo}
      customerName={despatch.customerName}
      lineIds={despatch.lines.map((line) => line.salesOrderLineId)}
    />
  ));
}
