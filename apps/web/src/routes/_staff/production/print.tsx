import type { DocketType } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { BackToJob, BackToOrder, JobSheetsPrint } from "@/components/production/job-sheet-print";
import {
  isDocketType,
  MAX_JOB_SHEETS,
  MAX_ORDER_JOB_SHEETS,
  parseOrderNo,
  parseWoNos,
} from "@/components/production/job-sheet-search";
import { onlyParams } from "@/lib/search-params";

/**
 * Several job sheets in one print run, one page each (Print all on outstanding job
 * sheets): `/production/print?wos=30014601,30014602`. With `order=300146`, an order's Print all
 * job sheets: in the order given, and the print dialog opens by itself.
 */

interface JobSheetsSearch {
  /** Comma-separated job numbers, in print order. */
  readonly wos?: string;
  readonly docket?: DocketType;
  /** Print only the jobs whose own docket is this one. */
  readonly only?: DocketType;
  /** The sales order whose job sheets these are. */
  readonly order?: number;
}

export const Route = createFileRoute("/_staff/production/print")({
  validateSearch: onlyParams((search: Record<string, unknown>): JobSheetsSearch => {
    const order = parseOrderNo(search.order);
    const wos = parseWoNos(search.wos, order ? MAX_ORDER_JOB_SHEETS : MAX_JOB_SHEETS);
    return {
      ...(wos.length > 0 ? { wos: wos.join(",") } : {}),
      ...(isDocketType(search.docket) ? { docket: search.docket } : {}),
      ...(isDocketType(search.only) ? { only: search.only } : {}),
      ...(order ? { order } : {}),
    };
  }),
  component: JobSheetsPrintPage,
});

function JobSheetsPrintPage() {
  const { wos, docket, only, order } = Route.useSearch();
  const navigate = Route.useNavigate();
  const woNos = parseWoNos(wos, order ? MAX_ORDER_JOB_SHEETS : MAX_JOB_SHEETS);
  const back = order ? <BackToOrder orderNo={order} /> : <BackToJob woNo={null} />;
  if (woNos.length === 0) {
    return (
      <PrintShell title="Job sheets" back={back}>
        <PrintNotice
          title="Nothing to print"
          reasons={["No jobs picked. Print job sheets from the outstanding job sheets list."]}
        />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={`${woNos.length} job sheets`} back={back}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <JobSheetsPrint
        woNos={woNos}
        docket={docket}
        only={only}
        orderNo={order}
        onDocketChange={(next) =>
          void navigate({
            search: ({ docket: _, ...rest }) => ({ ...rest, ...(next ? { docket: next } : {}) }),
            replace: true,
          })
        }
        onOnlyChange={(next) =>
          void navigate({
            search: ({ only: _, ...rest }) => ({ ...rest, ...(next ? { only: next } : {}) }),
            replace: true,
          })
        }
      />
    </ClientOnly>
  );
}
