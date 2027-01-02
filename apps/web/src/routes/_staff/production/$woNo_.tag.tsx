import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import { NoDocument } from "@/components/print/no-document";
import { BackToFloor, BackToJob } from "@/components/production/job-sheet-print";
import { ProductionTagsPrint } from "@/components/production/production-tag";
import { MAX_TAGS } from "@/components/production/tag-limit";
import { given } from "@/lib/given";
import { recordNo } from "@/lib/record-no";
import { onlyParams } from "@/lib/search-params";
import { useTouchScreen } from "@/lib/touch-screen";

/**
 * A job's production tags (Trello card 103), one to a letter page, outside the job page's
 * layout. The run lives in the link: `pallets` tags, `each` on every pallet and `last` on the
 * last; `seq` is the step the work comes off, so the tag names where it goes next. `from=floor`
 * comes from the shop floor: it prints at once and goes back to the machine.
 */
interface ProductionTagSearch {
  readonly pallets?: number;
  readonly each?: number;
  readonly last?: number;
  readonly seq?: number;
  readonly from?: "floor";
}

const whole = (value: unknown, max: number) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= max ? n : undefined;
};

export const Route = createFileRoute("/_staff/production/$woNo_/tag")({
  validateSearch: onlyParams(
    (search: Record<string, unknown>): ProductionTagSearch =>
      given({
        pallets: whole(search.pallets, MAX_TAGS),
        each: whole(search.each, 10_000_000),
        last: whole(search.last, 10_000_000),
        seq: whole(search.seq, 100_000),
        from: search.from === "floor" ? search.from : undefined,
      }),
  ),
  component: ProductionTagPage,
});

function ProductionTagPage() {
  const { woNo } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const no = recordNo(woNo);
  const floor = search.from === "floor";
  useTouchScreen(floor);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <NoDocument
        title="Production tags"
        back={<BackToJob woNo={null} />}
        why={`"${woNo}" is not a job number.`}
      />
    );
  }
  const back = floor ? <BackToFloor /> : <BackToJob woNo={no} />;
  return (
    <ClientOnly fallback={<NoDocument title={`Production tags for job ${no}`} back={back} />}>
      <ProductionTagsPrint
        woNo={no}
        back={back}
        autoPrint={floor}
        run={{
          pallets: search.pallets ?? 1,
          each: search.each ?? null,
          last: search.last ?? null,
          seq: search.seq ?? null,
        }}
        onRunChange={(run) =>
          void navigate({
            search: given({
              pallets: run.pallets,
              each: run.each ?? undefined,
              last: run.last ?? undefined,
              seq: run.seq ?? undefined,
              from: search.from,
            }),
            replace: true,
          })
        }
      />
    </ClientOnly>
  );
}
