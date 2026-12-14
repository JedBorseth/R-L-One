import type { DocketType } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import {
  BackToJob,
  isDocketType,
  JobSheetsPrint,
  parseWoNos,
} from "@/components/production/job-sheet-print";

/**
 * Several job sheets in one print run, one page each (OrderlineBOX's Print All on
 * Outstanding Job Sheets): `/production/print?wos=30014601,30014602`.
 */

interface JobSheetsSearch {
  /** Comma-separated job numbers, in print order. */
  readonly wos?: string;
  readonly docket?: DocketType;
}

export const Route = createFileRoute("/_staff/production/print")({
  validateSearch: (search: Record<string, unknown>): JobSheetsSearch => {
    const wos = parseWoNos(search.wos);
    return {
      ...(wos.length > 0 ? { wos: wos.join(",") } : {}),
      ...(isDocketType(search.docket) ? { docket: search.docket } : {}),
    };
  },
  component: JobSheetsPrintPage,
});

function JobSheetsPrintPage() {
  const { wos, docket } = Route.useSearch();
  const navigate = Route.useNavigate();
  const woNos = parseWoNos(wos);
  if (woNos.length === 0) {
    return (
      <PrintShell title="Job sheets" back={<BackToJob woNo={null} />}>
        <PrintNotice
          title="Nothing to print"
          reasons={[
            "No jobs picked. Print job sheets from the outstanding job sheets list, or list the job numbers in the address (?wos=30014601,30014602).",
          ]}
        />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={`${woNos.length} job sheets`} back={<BackToJob woNo={null} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <JobSheetsPrint
        woNos={woNos}
        docket={docket}
        onDocketChange={(next) =>
          void navigate({
            search: { ...(wos ? { wos } : {}), ...(next ? { docket: next } : {}) },
            replace: true,
          })
        }
      />
    </ClientOnly>
  );
}
