import type { DocketType } from "@rl-one/domain";
import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { BackToJob, JobSheetsPrint } from "@/components/production/job-sheet-print";
import { isDocketType, parseWoNos } from "@/components/production/job-sheet-search";

/**
 * Several job sheets in one print run, one page each (Print all on outstanding job
 * sheets): `/production/print?wos=30014601,30014602`.
 */

interface JobSheetsSearch {
  /** Comma-separated job numbers, in print order. */
  readonly wos?: string;
  readonly docket?: DocketType;
  /** Print only the jobs whose own docket is this one. */
  readonly only?: DocketType;
}

export const Route = createFileRoute("/_staff/production/print")({
  validateSearch: (search: Record<string, unknown>): JobSheetsSearch => {
    const wos = parseWoNos(search.wos);
    return {
      ...(wos.length > 0 ? { wos: wos.join(",") } : {}),
      ...(isDocketType(search.docket) ? { docket: search.docket } : {}),
      ...(isDocketType(search.only) ? { only: search.only } : {}),
    };
  },
  component: JobSheetsPrintPage,
});

function JobSheetsPrintPage() {
  const { wos, docket, only } = Route.useSearch();
  const navigate = Route.useNavigate();
  const woNos = parseWoNos(wos);
  if (woNos.length === 0) {
    return (
      <PrintShell title="Job sheets" back={<BackToJob woNo={null} />}>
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
        <PrintShell title={`${woNos.length} job sheets`} back={<BackToJob woNo={null} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <JobSheetsPrint
        woNos={woNos}
        docket={docket}
        only={only}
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
