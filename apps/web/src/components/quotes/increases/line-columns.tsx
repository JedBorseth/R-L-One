import type { SalesOrderLine } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import type { Column } from "@/components/data-table";
import { CustomerLink, OrderRef, PartLink, SpecLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Skeleton } from "@/components/ui/skeleton";

type Line = Pick<
  SalesOrderLine,
  | "customerPo"
  | "orderNo"
  | "lineNo"
  | "customerCode"
  | "specNo"
  | "versionNo"
  | "partId"
  | "partNo"
  | "description"
>;

export const lineColumns = (descriptionPriority: 2 | 3): ReadonlyArray<Column<Line>> => [
  {
    header: "Order",
    cell: (l) => <OrderRef customerPo={l.customerPo} orderNo={l.orderNo} lineNo={l.lineNo} link />,
    sort: (l) => l.customerPo || String(l.orderNo),
  },
  {
    header: "Customer",
    cell: (l) => <CustomerLink code={l.customerCode} />,
    sort: (l) => l.customerCode,
  },
  {
    header: "Item",
    cell: (l) =>
      l.specNo !== null ? (
        <SpecLink specNo={l.specNo} versionNo={l.versionNo} />
      ) : (
        <PartLink partId={l.partId}>{l.partNo}</PartLink>
      ),
    sort: (l) => l.partNo,
  },
  {
    header: "Description",
    priority: descriptionPriority,
    cell: (l) => <OneLine fill>{l.description}</OneLine>,
    className: fillColumn,
    sort: (l) => l.description,
  },
];

export function LinesLoaded({
  result,
  failed,
  none,
  children,
}: {
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<unknown> | null, unknown>;
  readonly failed: string;
  readonly none: string;
  readonly children: ReactNode;
}) {
  if (AsyncResult.isInitial(result)) return <Skeleton className="h-20 w-full" />;
  const isEmpty = AsyncResult.isSuccess(result) && !result.value?.length;
  if (AsyncResult.isSuccess(result) && !isEmpty) return children;
  return <p className="text-muted-foreground text-sm">{isEmpty ? none : failed}</p>;
}
