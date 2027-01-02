import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type Attachment,
  canEditAttachments,
  type DesignRequest,
  isDesignClosed,
  isOutsideOnly,
} from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CopyPlusIcon, Loader2Icon, PencilIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RecordFiles } from "@/components/app/record-files";
import { RecordTabs } from "@/components/app/record-tabs";
import { CommentThread } from "@/components/comments/comment-thread";
import { MoveButtons } from "@/components/design-requests/move";

import { RequestPictures } from "@/components/design-requests/request-files";
import { DesignDue, RushBadge } from "@/components/design-requests/request-list";
import { DetailList } from "@/components/detail-list";
import { CustomerLink, SpecLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { DetailPageSkeleton, ErrorMessage, QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { dateTime, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { recordNo } from "@/lib/record-no";
import { recordTab, searchParams } from "@/lib/search-params";
import { attachmentsKey, attachmentsQuery, copyAttachmentsMutation } from "@/rpc/attachments";
import { designRequestAtom } from "@/rpc/design-requests";

const DesignRequestDialog = openedLater(() =>
  import("@/components/design-requests/request-dialog").then((m) => m.DesignRequestDialog),
);

export const Route = createFileRoute("/_staff/design-requests/$requestNo")({
  validateSearch: searchParams(recordTab),
  component: DesignRequestPage,
});

function DesignRequestPage() {
  const { requestNo } = Route.useParams();
  const no = recordNo(requestNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <Page title="Design request">
        <ErrorMessage message={`"${requestNo}" is not a design request number.`} />
      </Page>
    );
  }
  return (
    <QueryView
      atom={designRequestAtom(no)}
      loading={<DetailPageSkeleton title={`Design request ${no}`} fields={8} />}
    >
      {(request) => <RequestView request={request} />}
    </QueryView>
  );
}

function RequestView({ request: r }: { readonly request: DesignRequest }) {
  const { user, can, canCall } = useAccess();
  const [editing, setEditing] = useState(false);
  const mayEdit = canCall("updateDesignRequest");
  const outside = isOutsideOnly(user.permissions);
  const files = useAtomValue(attachmentsQuery("designRequest", String(r.requestNo)));
  const details = (
    <>
      <Details request={r} />
      {AsyncResult.isSuccess(files) && <RequestPictures files={files.value} />}
    </>
  );
  return (
    <Page
      title={
        <span className="flex flex-wrap items-center gap-2">
          Design request {r.requestNo}
          <StatusBadge kind="designRequest" status={r.status} />
          {r.rush && <RushBadge />}
        </span>
      }
      description={r.company === "" ? r.title : `${r.title}, ${r.company}`}
      actions={
        canCall("moveDesignRequest") && (
          <div className="flex flex-wrap gap-2">
            {mayEdit && !isDesignClosed(r.status) && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                <PencilIcon />
                Edit
              </Button>
            )}
            <MoveButtons request={r} as={mayEdit ? "staff" : "designer"} />
          </div>
        )
      }
    >
      {mayEdit && <DesignRequestDialog request={r} open={editing} onOpenChange={setEditing} />}
      {outside ? (
        // The designer's whole page: what is wanted, its files and the conversation, in view at
        // once. The tabs beside them (History, Watch) are for staff.
        <>
          {details}
          <RecordFiles
            kind="designRequest"
            recordKey={String(r.requestNo)}
            description="What R&L Packaging sent, and your drawings. Add a PDF beside each CAD file."
          />
          <Section title="Comments">
            <CommentThread
              kind="designRequest"
              recordKey={String(r.requestNo)}
              watchButton={false}
            />
          </Section>
        </>
      ) : (
        <RecordTabs
          wrapOnPhone
          kind="designRequest"
          recordKey={r.requestNo}
          documents={
            r.itemNo !== null &&
            canEditAttachments("spec", can) &&
            canCall("copyAttachments") && <CopyToItem requestNo={r.requestNo} itemNo={r.itemNo} />
          }
          tabs={[{ value: "details", label: "Details", content: details }]}
        />
      )}
    </Page>
  );
}

function Details({ request: r }: { readonly request: DesignRequest }) {
  const { canCall } = useAccess();
  return (
    <Section title="Request">
      <DetailList
        items={[
          ["What to draw", r.title],
          [
            "Customer",
            r.customerCode === null ? (
              text(r.company)
            ) : (
              <span key="c">
                <CustomerLink code={r.customerCode} /> {r.company}
              </span>
            ),
          ],
          [
            "Item",
            r.itemNo === null ? (
              "—"
            ) : canCall("getSpec") ? (
              <SpecLink key="i" specNo={r.itemNo} />
            ) : (
              r.itemNo
            ),
          ],
          ["CAD number", text(r.cadNo)],
          ["Style", text(r.style)],
          ["Inside size", text(r.insideSize)],
          ["Board", text(r.board)],
          ["Closure", text(r.closure)],
          ["Finished sheet size", text(r.sheetSize)],
          ["Print", text(r.print)],
          ["Sample", r.sampleNeeded ? "We will cut one from the drawing" : "Not needed"],
          [
            "Details",
            <span key="d" className="whitespace-pre-line">
              {text(r.details)}
            </span>,
          ],
          ["Drawing due by", <DesignDue key="due" request={r} />],
          ["Sent", `${dateTime(r.createdAt)}${r.createdByName ? ` by ${r.createdByName}` : ""}`],
          ...(r.status === "new"
            ? []
            : [
                [
                  "Last moved",
                  `${dateTime(r.movedAt)}${r.movedByName ? ` by ${r.movedByName}` : ""}`,
                ] as const,
              ]),
        ]}
      />
    </Section>
  );
}

/** The request's files the item does not have yet, copied over with one button. */
function CopyToItem({
  requestNo,
  itemNo,
}: {
  readonly requestNo: number;
  readonly itemNo: string;
}) {
  const copy = useAtomSet(copyAttachmentsMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const filesOf = (result: AsyncResult.AsyncResult<ReadonlyArray<Attachment>, unknown>) =>
    AsyncResult.isSuccess(result) ? result.value : null;
  const here = filesOf(useAtomValue(attachmentsQuery("designRequest", String(requestNo))));
  const onItem = filesOf(useAtomValue(attachmentsQuery("spec", itemNo)));
  const left =
    here?.filter(
      (f) =>
        onItem !== null &&
        !onItem.some((i) => i.fileName === f.fileName && i.revision === f.revision),
    ) ?? [];
  if (left.length === 0) return null;
  const run = async () => {
    setBusy(true);
    const exit = await copy({
      payload: { kind: "spec", key: itemNo, ids: left.slice(0, 50).map((f) => f.id) },
      reactivityKeys: [attachmentsKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) toast.success(`Files copied to item ${itemNo}`);
    else toast.error(describeExit(exit));
  };
  return (
    <div>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void run()}>
        {busy ? <Loader2Icon className="animate-spin" /> : <CopyPlusIcon />}
        Copy {left.length === 1 ? "1 file" : `${left.length} files`} to item {itemNo}
      </Button>
    </div>
  );
}
