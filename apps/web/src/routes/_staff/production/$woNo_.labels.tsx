import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { DocumentSkeleton, PrintNotice, PrintShell } from "@/components/print/print-page";
import { BackToJob } from "@/components/production/job-sheet-print";
import { PalletLabelsPrint } from "@/components/production/pallet-labels";

/**
 * A job's pallet labels, one 4 x 6 label a page, outside the job page's layout; `?blind=1`
 * prints them without RL Packaging's name for goods shipped anonymously.
 */
interface PalletLabelsSearch {
  readonly blind?: boolean;
}

export const Route = createFileRoute("/_staff/production/$woNo_/labels")({
  validateSearch: (search: Record<string, unknown>): PalletLabelsSearch =>
    search.blind === true || search.blind === 1 || search.blind === "1" || search.blind === "true"
      ? { blind: true }
      : {},
  component: PalletLabelsPage,
});

function PalletLabelsPage() {
  const { woNo } = Route.useParams();
  const { blind = false } = Route.useSearch();
  const navigate = Route.useNavigate();
  const no = Number(woNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Pallet labels" back={<BackToJob woNo={null} />}>
        <PrintNotice title="Can't print" reasons={[`"${woNo}" is not a job number.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={`Pallet labels for job ${no}`} back={<BackToJob woNo={no} />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <PalletLabelsPrint
        woNo={no}
        blind={blind}
        onBlindChange={(next) =>
          void navigate({ search: next ? { blind: true } : {}, replace: true })
        }
      />
    </ClientOnly>
  );
}
