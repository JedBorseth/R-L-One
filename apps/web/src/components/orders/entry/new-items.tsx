import { useAtomValue } from "@effect/atom-react";
import type { OrderItem, SpecDetail } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ExternalLinkIcon, PencilIcon, RulerIcon, XIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Code, EmptyMessage } from "@/components/app/page";
import { SpecAiConversion } from "@/components/specs/spec-ai-conversion";
import {
  QtyBreaks,
  RouteSteps,
  SectionTitle,
  SpecFacts,
  SpecSize,
} from "@/components/specs/spec-detail";
import { SpecEditButton } from "@/components/specs/spec-edit-button";
import { SpecStatusBadge } from "@/components/specs/spec-format";
import { useCanEditDesign } from "@/components/specs/spec-in-place";

import {
  isSpecEditable,
  SpecReadinessPanel,
  specReadiness,
} from "@/components/specs/spec-readiness";
import { SpecStatusActions } from "@/components/specs/spec-status-actions";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { openedLater } from "@/lib/preloadable";
import { orderItemsQuery } from "@/rpc/order-entry";
import { specQuery, specSummaryQuery } from "@/rpc/specs";

const SpecRouteDialog = openedLater(() =>
  import("@/components/specs/spec-panel-editors").then((m) => m.SpecRouteDialog),
);
const QtyBreaksDialog = openedLater(() =>
  import("@/components/specs/spec-panel-editors").then((m) => m.QtyBreaksDialog),
);

/** An item of the order being typed that can't be ordered until this version is approved. */
export interface WaitingItem {
  readonly specNo: string;
  readonly versionNo: number;
}

/**
 * The items the order being typed is waiting for: made with "New item", or picked before they
 * were approved. Each is set up in a panel beside the order, and goes on it as a line once it is
 * approved, here or by someone else.
 */
export function WaitingItems({
  items,
  customerCode,
  orderNo,
  open,
  onOpen,
  onReady,
  onRemove,
}: {
  readonly items: ReadonlyArray<WaitingItem>;
  readonly customerCode: string;
  readonly orderNo: number | undefined;
  /** The item whose panel is open. */
  readonly open: string | null;
  readonly onOpen: (specNo: string | null) => void;
  readonly onReady: (item: OrderItem) => void;
  readonly onRemove: (specNo: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <>
      <ul className="grid gap-1 border-t px-(--panel-p) py-2 text-sm" data-testid="new-items">
        {items.map((item) => (
          <WaitingRow
            key={item.specNo}
            item={item}
            customerCode={customerCode}
            orderNo={orderNo}
            onOpen={() => onOpen(item.specNo)}
            onReady={onReady}
            onRemove={() => onRemove(item.specNo)}
          />
        ))}
      </ul>
      <Sheet open={open !== null} onOpenChange={(next) => !next && onOpen(null)}>
        <SheetContent
          className="w-full gap-0 overflow-y-auto sm:max-w-xl"
          onCloseAutoFocus={(e) => {
            // An item that has just gone on the order has the cursor in its quantity.
            if (document.activeElement !== document.body) e.preventDefault();
          }}
        >
          {/* React passes a form's submit up through the panel to the order's own form. */}
          <div className="contents" onSubmit={(e) => e.stopPropagation()}>
            {open !== null && <SetUpItem key={open} specNo={open} />}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

function WaitingRow({
  item,
  customerCode,
  orderNo,
  onOpen,
  onReady,
  onRemove,
}: {
  readonly item: WaitingItem;
  readonly customerCode: string;
  readonly orderNo: number | undefined;
  readonly onOpen: () => void;
  readonly onReady: (item: OrderItem) => void;
  readonly onRemove: () => void;
}) {
  const result = useAtomValue(
    orderItemsQuery({
      customerCode,
      specNo: item.specNo,
      ...(orderNo === undefined ? {} : { orderNo }),
    }),
  );
  const done = useRef(false);
  // An older version may be approved already: it is this one the order waits for.
  const ready = AsyncResult.isSuccess(result)
    ? result.value.find((i) => i.versionNo >= item.versionNo)
    : undefined;
  useEffect(() => {
    if (!ready || done.current) return;
    done.current = true;
    onReady(ready);
  }, [ready, onReady]);
  const name = itemNumber(item.specNo, item.versionNo);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-muted-foreground min-w-0">
        Item <Code>{name}</Code> is pending. It goes on this order once it is approved.
      </span>
      <Button variant="outline" size="sm" onClick={onOpen}>
        Set up {name}
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Leave ${name} off the order`}
        title="Leave it off the order"
        onClick={onRemove}
      >
        <XIcon />
      </Button>
    </li>
  );
}

/** What an item needs before it can be ordered, changed and approved without leaving the order. */
function SetUpItem({ specNo }: { readonly specNo: string }) {
  const result = useAtomValue(specQuery(specNo));
  return AsyncResult.builder(result)
    .onInitial(() => (
      <>
        <SheetHeader className="border-b p-5">
          <SheetTitle className="font-mono">{specNo}</SheetTitle>
          <SheetDescription>Loading…</SheetDescription>
        </SheetHeader>
        <div className="space-y-4 p-5">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </>
    ))
    .onFailure((cause) => (
      <>
        <SheetHeader className="border-b p-5">
          <SheetTitle className="font-mono">{specNo}</SheetTitle>
          <SheetDescription>Not available</SheetDescription>
        </SheetHeader>
        <EmptyMessage
          icon={RulerIcon}
          title={`Item ${specNo} couldn't be loaded`}
          description={describeCause(cause)}
        />
      </>
    ))
    .onSuccess((spec) => <SetUpFields spec={spec} />)
    .render();
}

function SetUpFields({ spec }: { readonly spec: SpecDetail }) {
  const { can, canCall } = useAccess();
  const seesPrices = can("prices.view");
  const checks = specReadiness(spec, { seesPrices });
  const editable = isSpecEditable(spec);
  const canEditDesign = useCanEditDesign()(spec);
  const [editing, setEditing] = useState<"breaks" | "route" | null>(null);
  const closeEditor = (open: boolean) => !open && setEditing(null);
  // The style's and board's names, which the item itself holds only as ids.
  const found = useAtomValue(specSummaryQuery(spec.specNo, spec.archived));
  const summary = AsyncResult.isSuccess(found)
    ? found.value.find((s) => s.specNo === spec.specNo)
    : undefined;
  return (
    <>
      <SheetHeader className="space-y-1 border-b p-5">
        <div className="flex flex-wrap items-center gap-2.5 pr-8">
          <SheetTitle className="font-mono text-lg tracking-tight">
            {itemNumber(spec.specNo, spec.versionNo)}
          </SheetTitle>
          <SpecStatusBadge status={spec.status} />
        </div>
        <SheetDescription className="text-foreground text-sm">
          {spec.description || "No description"}
        </SheetDescription>
        <p className="text-muted-foreground text-xs">
          The order stays as you typed it. Approving the item puts it on the order.
        </p>
        <div className="flex flex-wrap gap-2 pt-2 empty:hidden">
          <SpecStatusActions spec={spec} checks={checks} />
        </div>
      </SheetHeader>
      <div className="space-y-6 p-5">
        <SpecAiConversion spec={spec} />
        {editable && <SpecReadinessPanel checks={checks} />}
        <Section
          title="Design and board"
          action={canEditDesign && <SpecEditButton spec={spec} label="Edit design and board" />}
        >
          <SpecSize spec={spec} />
          <SpecFacts spec={spec} summary={summary} />
        </Section>
        <Section
          title={seesPrices ? "Price breaks" : "Quantity breaks"}
          action={
            editable &&
            seesPrices &&
            canCall("setSpecQtyBreaks") && (
              <EditButton label="Edit price breaks" onClick={() => setEditing("breaks")} />
            )
          }
        >
          <QtyBreaks spec={spec} />
        </Section>
        <Section
          title="Route"
          action={
            editable &&
            canCall("setSpecRoute") && (
              <EditButton label="Edit route" onClick={() => setEditing("route")} />
            )
          }
        >
          <RouteSteps route={spec.route} />
        </Section>
        <Link
          to="/specs/$specNo"
          params={{ specNo: spec.specNo }}
          search={{}}
          target="_blank"
          className="text-brand inline-flex items-center gap-1 text-sm underline-offset-4 hover:underline"
        >
          Open the whole item in a new tab
          <ExternalLinkIcon className="size-3.5" aria-hidden />
        </Link>
      </div>
      <QtyBreaksDialog spec={spec} open={editing === "breaks"} onOpenChange={closeEditor} />
      <SpecRouteDialog spec={spec} open={editing === "route"} onOpenChange={closeEditor} />
    </>
  );
}

function Section({
  title,
  action,
  children,
}: {
  readonly title: string;
  readonly action: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <SectionTitle>{title}</SectionTitle>
        {action}
      </div>
      {children}
    </section>
  );
}

function EditButton({ label, onClick }: { readonly label: string; readonly onClick: () => void }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick} aria-label={label}>
      <PencilIcon />
      Edit
    </Button>
  );
}
