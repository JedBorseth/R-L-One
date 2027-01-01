import type { DocketType } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { BackToJob, JobSheetsPrint } from "@/components/production/job-sheet-print";
import { isDocketType } from "@/components/production/job-sheet-search";
import { recordNo } from "@/lib/record-no";
import { onlyParams } from "@/lib/search-params";

/**
 * One job's job sheet, ready to print. The `_` keeps it out of the job page's layout so it
 * prints on its own; `?docket=` picks another docket layout. `?from=floor` comes from the shop
 * floor's Print job sheet button: it prints at once and goes back to the machine.
 */

interface JobSheetSearch {
  readonly docket?: DocketType;
  readonly from?: "floor";
}

export const Route = createFileRoute("/_staff/production/$woNo_/print")({
  validateSearch: onlyParams(
    (search: Record<string, unknown>): JobSheetSearch => ({
      ...(isDocketType(search.docket) ? { docket: search.docket } : {}),
      ...(search.from === "floor" ? { from: "floor" as const } : {}),
    }),
  ),
  component: JobSheetPrintPage,
});

function JobSheetPrintPage() {
  const { woNo } = Route.useParams();
  const { docket, from } = Route.useSearch();
  const navigate = Route.useNavigate();
  const no = recordNo(woNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Job sheet" back={<BackToJob woNo={null} />}>
        <PrintNotice title="Can't print" reasons={[`"${woNo}" is not a job number.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={`Job sheet ${no}`} back={<BackToJob woNo={no} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <JobSheetsPrint
        woNos={[no]}
        docket={docket}
        floor={from === "floor"}
        onDocketChange={(next) =>
          void navigate({
            search: { ...(next ? { docket: next } : {}), ...(from ? { from } : {}) },
            replace: true,
          })
        }
      />
    </ClientOnly>
  );
}
