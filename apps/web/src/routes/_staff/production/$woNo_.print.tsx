import type { DocketType } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { NoDocument } from "@/components/print/no-document";
import { BackToJob, JobSheetsPrint } from "@/components/production/job-sheet-print";
import { isDocketType } from "@/components/production/job-sheet-search";
import { given } from "@/lib/given";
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
    (search: Record<string, unknown>): JobSheetSearch =>
      given({
        docket: isDocketType(search.docket) ? search.docket : undefined,
        from: search.from === "floor" ? search.from : undefined,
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
      <NoDocument
        title="Job sheet"
        back={<BackToJob woNo={null} />}
        why={`"${woNo}" is not a job number.`}
      />
    );
  }
  return (
    <ClientOnly fallback={<NoDocument title={`Job sheet ${no}`} back={<BackToJob woNo={no} />} />}>
      <JobSheetsPrint
        woNos={[no]}
        docket={docket}
        floor={from === "floor"}
        onDocketChange={(next) =>
          void navigate({ search: given({ docket: next, from }), replace: true })
        }
      />
    </ClientOnly>
  );
}
