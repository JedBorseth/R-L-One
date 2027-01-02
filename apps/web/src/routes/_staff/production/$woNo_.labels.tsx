import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { NoDocument } from "@/components/print/no-document";
import { BackToFloor, BackToJob } from "@/components/production/job-sheet-print";
import type { LabelAddress, LabelOptions } from "@/components/production/pallet-label-run";
import { PalletLabelsPrint } from "@/components/production/pallet-labels";
import { given } from "@/lib/given";
import { recordNo } from "@/lib/record-no";
import { onlyParams } from "@/lib/search-params";
import { useTouchScreen } from "@/lib/touch-screen";

/**
 * A job's pallet labels, one to a letter page, outside the job page's layout. The options
 * live in the link, so a run can be reprinted from it: `?blind=1` prints them without RL
 * Packaging's name for goods shipped anonymously; `address` prints RL Packaging's (`company`)
 * or the customer's (`customer`) address; `ahead=1` prints labels before production from a
 * number of labels and a pallet quantity; `pallets` picks the pallets to label (a booking's);
 * `blankAddress=1` leaves a line to write the delivery address in; `supplier` is the purchase
 * order of a supplier label. `from=floor` comes from a machine's tablet, and goes back to it.
 */
interface PalletLabelsSearch {
  readonly blind?: boolean;
  readonly ahead?: boolean;
  readonly address?: LabelAddress;
  /** Pallet ids, comma separated. */
  readonly pallets?: string;
  readonly blankAddress?: boolean;
  /** The PO number of a supplier label. */
  readonly supplier?: number;
  readonly from?: "floor";
}

const yes = (value: unknown) =>
  value === true || value === 1 || value === "1" || value === "true" || undefined;

export const Route = createFileRoute("/_staff/production/$woNo_/labels")({
  validateSearch: onlyParams((search: Record<string, unknown>): PalletLabelsSearch => {
    const supplier = Number(search.supplier);
    const pallets = typeof search.pallets === "number" ? String(search.pallets) : search.pallets;
    return given({
      blind: yes(search.blind),
      ahead: yes(search.ahead),
      blankAddress: yes(search.blankAddress),
      supplier: Number.isInteger(supplier) && supplier > 0 ? supplier : undefined,
      address:
        search.address === "company" || search.address === "customer" ? search.address : undefined,
      pallets: typeof pallets === "string" && /^\d+(,\d+)*$/.test(pallets) ? pallets : undefined,
      from: search.from === "floor" ? search.from : undefined,
    });
  }),
  component: PalletLabelsPage,
});

function PalletLabelsPage() {
  const { woNo } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const floor = search.from === "floor";
  useTouchScreen(floor);
  const no = recordNo(woNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <NoDocument
        title="Pallet labels"
        back={<BackToJob woNo={null} />}
        why={`"${woNo}" is not a job number.`}
      />
    );
  }
  const options: LabelOptions = {
    blind: search.blind ?? false,
    ahead: search.ahead ?? false,
    address: search.address ?? null,
    blankAddress: search.blankAddress ?? false,
    supplierPo: search.supplier ?? null,
  };
  return (
    <ClientOnly
      fallback={
        <NoDocument
          title={`Pallet labels for job ${no}`}
          back={floor ? <BackToFloor /> : <BackToJob woNo={no} />}
        />
      }
    >
      <PalletLabelsPrint
        woNo={no}
        options={options}
        floor={floor}
        palletIds={search.pallets?.split(",").map(Number) ?? null}
        onOptionsChange={(next) =>
          void navigate({
            search: (prev) =>
              given({
                pallets: next.ahead ? undefined : prev.pallets,
                from: prev.from,
                blind: next.blind || undefined,
                ahead: next.ahead || undefined,
                address: next.address ?? undefined,
                blankAddress: next.blankAddress || undefined,
                supplier: next.supplierPo ?? undefined,
              }),
            replace: true,
          })
        }
      />
    </ClientOnly>
  );
}
