import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  type Attachment,
  businessDate,
  type CompanySettings,
  canEditAttachments,
  canViewAttachments,
  type IsoDate,
  MAX_REQUEST_SUPPLIERS,
  type PurchaseOrderSendMethod,
  printedDescription,
  type SupplierRequest,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  ArrowLeftIcon,
  BanIcon,
  CalculatorIcon,
  ClipboardCopyIcon,
  Loader2Icon,
  MailCheckIcon,
  MailIcon,
  PencilIcon,
  ShoppingCartIcon,
  TagIcon,
  UsersIcon,
} from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { RecordFiles } from "@/components/app/record-files";
import { DataTable } from "@/components/data-table";
import { DocumentEmailDialog } from "@/components/email/document-email-dialog";
import { useMayEmail } from "@/components/email/email-access";
import { EmailLog, useDocumentEmails } from "@/components/email/email-log";
import { signOff } from "@/components/email/sign-off";
import { HistoryButton } from "@/components/history/history-sheet";
import { fillColumn, OneLine } from "@/components/one-line";
import { PriceInput } from "@/components/price-input";
import {
  AddressBlock,
  DocumentSkeleton,
  FactList,
  Letterhead,
  PrintButton,
  PrintNotice,
  PrintSheet,
  PrintShell,
  SectionHeading,
} from "@/components/print/print-page";
import { sendMethodLabels } from "@/components/purchasing/po-actions";
import { filesToSend } from "@/components/purchasing/po-wording";
import { OrdersRaised, RequestComparison } from "@/components/purchasing/request-comparison";
import {
  requestItemDetails,
  requestItemName,
  requestQuantity,
} from "@/components/purchasing/request-item";
import { RequestOrderDialog } from "@/components/purchasing/request-order-dialog";
import { SupplierDetails } from "@/components/purchasing/supplier-details";
import { SupplierList } from "@/components/purchasing/supplier-list";
import {
  draftsOf,
  type ItemDraft,
  itemsToSend,
  RequestItemsEditor,
} from "@/components/purchasing/supplier-request-items";
import { UsePricesDialog } from "@/components/purchasing/use-prices-dialog";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { useSupplierCurrency } from "@/lib/cad-rates";
import { describeExit } from "@/lib/errors";
import { dateTime, formatDate, formatNumber, todayIso } from "@/lib/format";
import { cadTwin, currencySign } from "@/lib/price-twin";
import { endOn } from "@/lib/sentence";
import { pricedPerWords } from "@/lib/units";
import { queryIf } from "@/rpc/allowed";
import { attachmentsKey, attachmentsQuery, copyAttachmentsMutation } from "@/rpc/attachments";
import { documentEmailKeys, emailSupplierRequestMutation } from "@/rpc/document-emails";
import { companySettingsAtom } from "@/rpc/invoices";
import {
  askOtherSuppliersAtom,
  cancelSupplierRequestAtom,
  recordSupplierRequestReplyAtom,
  recordSupplierRequestSentAtom,
  requestGroupAtom,
  supplierRequestAtom,
  supplierRequestsKey,
  updateSupplierRequestAtom,
} from "@/rpc/purchasing";

/**
 * One supplier quote request (OrderlineBOX `PCKp023`): the request as the supplier gets it,
 * ready to email from orders@, print, save as PDF or copy into an email; marking it sent; and
 * the supplier's prices once they reply.
 */
export const Route = createFileRoute("/_staff/purchasing/supplier-requests/$requestNo")({
  component: SupplierRequestPage,
});

function BackToRequests() {
  return (
    <Link
      to="/purchasing/supplier-requests"
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-sm"
    >
      <ArrowLeftIcon className="size-3.5" />
      Quote requests
    </Link>
  );
}

function SupplierRequestPage() {
  const { requestNo } = Route.useParams();
  const no = Number(requestNo);
  const title = `Quote request ${requestNo}`;
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title={title} back={<BackToRequests />}>
        <PrintNotice title="Not found" reasons={[`"${requestNo}" is not a request number.`]} />
      </PrintShell>
    );
  }
  return (
    <ClientOnly
      fallback={
        <PrintShell title={title} back={<BackToRequests />}>
          <DocumentSkeleton />
        </PrintShell>
      }
    >
      <RequestView requestNo={no} />
    </ClientOnly>
  );
}

/** Each item of the kit list with its own quantities. */
const itemsWithBreaks = (r: SupplierRequest) =>
  r.items.map((item) => ({ item, breaks: r.breaks.filter((b) => b.itemSeq === item.seq) }));

/** What the price is to be per, when it isn't simply each: the supplier can't guess it. */
const pricedPerLine = (breaks: SupplierRequest["breaks"]): ReadonlyArray<string> => {
  const units = [...new Set(breaks.map((b) => b.priceUnitCode))];
  return units.length === 1 && units[0] !== "EAC"
    ? [`Please give your price ${pricedPerWords(units[0]!)}.`]
    : [];
};

/**
 * The request as plain text, for an email: every item, each with its quantities, the files that
 * go with it, then `end`.
 */
const requestText = (r: SupplierRequest, files: ReadonlyArray<string>, end: string) =>
  [
    `Request for quotation ${r.requestNo}`,
    "",
    ...(r.items.length === 1
      ? [
          `Please quote for: ${requestItemName(r.items[0]!)}`,
          ...requestItemDetails(r.items[0]!),
          ...r.breaks.map((b) => `- ${requestQuantity(r.items[0], b)}`),
          ...pricedPerLine(r.breaks),
        ]
      : [
          `Please quote for these ${r.items.length} items:`,
          ...itemsWithBreaks(r).flatMap(({ item, breaks }) => [
            "",
            `${item.seq}. ${requestItemName(item)}`,
            ...requestItemDetails(item).map((line) => `   ${line}`),
            ...breaks.map((b) => `   - ${requestQuantity(item, b)}`),
            ...pricedPerLine(breaks).map((line) => `   ${line}`),
          ]),
        ]),
    ...(files.length > 0 ? ["", `Drawings and files with this request: ${files.join(", ")}.`] : []),
    ...(r.replyBy ? ["", `Please reply by ${formatDate(r.replyBy)}.`] : []),
    ...(r.notes ? ["", r.notes] : []),
    "",
    end,
  ].join("\n");

function RequestView({ requestNo }: { readonly requestNo: number }) {
  const result = useAtomValue(supplierRequestAtom(requestNo));
  const company = AsyncResult.getOrElse(useAtomValue(companySettingsAtom), () => null);
  const { can, canCall } = useAccess();
  const attached = useAtomValue(
    queryIf(canViewAttachments("supplierRequest", can), () =>
      attachmentsQuery("supplierRequest", String(requestNo)),
    ),
  );
  const files = filesToSend(AsyncResult.isSuccess(attached) ? (attached.value ?? []) : []);
  const [dialog, setDialog] = useState<
    "sent" | "edit" | "cancel" | "use" | "keep" | "others" | null
  >(null);
  /** The supplier's answer being bought at: this request's, or another's beside it. */
  const [ordering, setOrdering] = useState<SupplierRequest | null>(null);
  const groupNo = AsyncResult.isSuccess(result) ? result.value.groupNo : null;
  const grouped = useAtomValue(queryIf(groupNo !== null, () => requestGroupAtom(groupNo!)));
  const title = `Quote request ${requestNo}`;
  const back = <BackToRequests />;
  if (AsyncResult.isFailure(result)) {
    return (
      <PrintShell title={title} back={back}>
        <PrintNotice title="Not found" reasons={[`Quote request ${requestNo} was not found.`]} />
      </PrintShell>
    );
  }
  if (!AsyncResult.isSuccess(result)) {
    return (
      <PrintShell title={title} back={back}>
        <DocumentSkeleton />
      </PrintShell>
    );
  }
  const request = result.value;
  const group = (AsyncResult.isSuccess(grouped) ? grouped.value : null) ?? [];
  const others = group.filter((r) => r.requestNo !== requestNo);
  const priced = request.status !== "cancelled" && request.breaks.some((b) => b.price !== null);
  const canOrder = canCall("raiseSupplierRequestOrder") && canCall("supplierRequestChoices");
  const canKeep = canCall("keepSupplierRequestPrices") && canCall("supplierRequestChoices");
  const open = request.status === "draft" || request.status === "sent";
  const close = () => setDialog(null);
  // Without `costs.view` the prices come blank, so there is nothing to use.
  const canUse =
    request.breaks.some((b) => b.price !== null) &&
    (canCall("saveQuote") || canCall("addBoard")) &&
    canCall("getQuotingSetup");
  return (
    <PrintShell
      title={title}
      back={back}
      actions={
        <>
          <HistoryButton kind="supplierRequest" recordKey={requestNo} title={title} />
          {request.status !== "cancelled" && (
            <>
              {request.status === "draft" && canCall("updateSupplierRequest") && (
                <Button variant="outline" onClick={() => setDialog("edit")}>
                  <PencilIcon />
                  Edit
                </Button>
              )}
              <Button
                variant="outline"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      requestText(request, files.map(fileName), company?.name ?? ""),
                    );
                    toast.success("Request copied: paste it into an email", {
                      description:
                        files.length > 0
                          ? `Attach ${files.length === 1 ? "its file" : `its ${files.length} files`} to it too.`
                          : undefined,
                    });
                  } catch {
                    toast.error("Couldn't copy: your browser blocked the clipboard");
                  }
                }}
              >
                <ClipboardCopyIcon />
                Copy text
              </Button>
              {open && <EmailRequestButton request={request} files={files} company={company} />}
              {open && canCall("recordSupplierRequestSent") && (
                <Button variant="outline" onClick={() => setDialog("sent")}>
                  <MailCheckIcon />
                  {request.sentAt ? "Mark as sent again" : "Mark as sent"}
                </Button>
              )}
              {canCall("askOtherSuppliers") && (
                <Button variant="outline" onClick={() => setDialog("others")}>
                  <UsersIcon />
                  Ask other suppliers
                </Button>
              )}
              {canUse && (
                <Button variant="outline" onClick={() => setDialog("use")}>
                  <CalculatorIcon />
                  Use these prices
                </Button>
              )}
              {priced && canKeep && (
                <Button variant="outline" onClick={() => setDialog("keep")}>
                  <TagIcon />
                  Keep prices
                </Button>
              )}
              {priced && canOrder && (
                <Button onClick={() => setOrdering(request)}>
                  <ShoppingCartIcon />
                  Raise PO
                </Button>
              )}
              <PrintButton printOnOpen={false} />
            </>
          )}
        </>
      }
    >
      <RequestStatus request={request} onCancel={() => setDialog("cancel")} />
      <RequestComparison
        requests={group}
        current={requestNo}
        canOrder={canOrder}
        onOrder={setOrdering}
      />
      <RequestEmails requestNo={requestNo} />
      <RequestFiles request={request} others={others} />
      <SupplierDetails supplierCode={request.supplierCode}>
        {(supplier) => (
          <RequestDocument
            request={request}
            company={company}
            files={files.map(fileName)}
            supplierAddress={
              supplier && {
                name: supplier.name,
                lines: supplier.addressLines,
                city: supplier.city,
                region: supplier.region,
                postcode: supplier.postcode,
                country: supplier.country,
                phone: supplier.phone,
              }
            }
          />
        )}
      </SupplierDetails>
      {dialog === "sent" && <MarkSentDialog request={request} onClose={close} />}
      {dialog === "edit" && (
        <EditDialog
          request={request}
          otherDrafts={others.filter((r) => r.status === "draft").length}
          onClose={close}
        />
      )}
      {dialog === "others" && (
        <AskOthersDialog
          request={request}
          asked={group.length === 0 ? [request] : group}
          onClose={close}
        />
      )}
      {dialog === "keep" && <RequestOrderDialog request={request} mode="keep" onClose={close} />}
      {ordering && (
        <RequestOrderDialog request={ordering} mode="order" onClose={() => setOrdering(null)} />
      )}
      {dialog === "use" && <UsePricesDialog request={request} onClose={close} />}
      {dialog === "cancel" && <CancelDialog request={request} onClose={close} />}
    </PrintShell>
  );
}

/**
 * Email the request to the supplier: the text itself, no PDF, with the request's files. Once it
 * has gone it is sent.
 */
function EmailRequestButton({
  request,
  files,
  company,
}: {
  readonly request: SupplierRequest;
  readonly files: ReadonlyArray<Attachment>;
  readonly company: CompanySettings | null;
}) {
  const mayEmail = useMayEmail("supplier_request");
  const { user } = useAccess();
  const send = useAtomSet(emailSupplierRequestMutation, { mode: "promiseExit" });
  const [open, setOpen] = useState(false);
  if (!mayEmail) return null;
  const { requestNo } = request;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <MailIcon />
        Email supplier
      </Button>
      <DocumentEmailDialog
        open={open}
        onOpenChange={setOpen}
        title={`Email quote request ${requestNo}`}
        description={`To ${endOn(request.supplierName)} Look it over: nothing goes until you press Send email. Once it has gone the request is marked sent.`}
        document="supplier_request"
        numbers={[requestNo]}
        name={`quote request ${requestNo}`}
        subject={`Request for quotation ${requestNo}`}
        body={`Hello,\n\n${requestText(request, files.map(fileName), signOff(user.name, company))}`}
        files={files}
        send={({ recipients, subject, body, site }) =>
          send({
            payload: {
              requestNo,
              recipients,
              subject,
              body,
              attachmentIds: files.map((f) => f.id),
              site,
            },
            reactivityKeys: documentEmailKeys("supplier_request", [requestNo]),
          })
        }
      />
    </>
  );
}

/** Who the request was emailed to. Hidden until someone has tried. */
function RequestEmails({ requestNo }: { readonly requestNo: number }) {
  const emails = useDocumentEmails("supplier_request", requestNo);
  return emails.length === 0 ? null : (
    <section aria-label="Request emails" className="print:hidden">
      <EmailLog emails={emails} />
    </section>
  );
}

/** A file as the supplier reads it: its name, with a drawing's revision. */
const fileName = (file: Attachment) =>
  file.revision ? `${file.fileName} (revision ${file.revision})` : file.fileName;

/** The drawings and samples that go with the request, and the quote's to take from. */
function RequestFiles({
  request,
  others,
}: {
  readonly request: SupplierRequest;
  /** The same request to other suppliers. */
  readonly others: ReadonlyArray<SupplierRequest>;
}) {
  const { can } = useAccess();
  const key = String(request.requestNo);
  const canAdd = canEditAttachments("supplierRequest", can);
  return (
    <div className="grid gap-4 print:hidden">
      <RecordFiles
        kind="supplierRequest"
        recordKey={key}
        title="Files for the supplier"
        description="Drawings and photos that go with the request. The request names them, and Email supplier attaches them."
      />
      {canAdd && request.quoteNo !== null && canViewAttachments("quote", can) && (
        <FilesToTake
          requestKey={key}
          title="Files on the quote"
          from={[{ kind: "quote", key: String(request.quoteNo) }]}
        />
      )}
      {canAdd && others.length > 0 && (
        <FilesToTake
          requestKey={key}
          title="Files on the other suppliers' requests"
          from={others.map((r) => ({ kind: "supplierRequest", key: String(r.requestNo) }))}
        />
      )}
    </div>
  );
}

/** Files kept elsewhere and not on the request yet, each with a button that copies it over. */
function FilesToTake({
  requestKey,
  title,
  from,
}: {
  readonly requestKey: string;
  readonly title: string;
  readonly from: ReadonlyArray<{
    readonly kind: "quote" | "supplierRequest";
    readonly key: string;
  }>;
}) {
  const copy = useAtomSet(copyAttachmentsMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState<number | null>(null);
  const none = () => [] as ReadonlyArray<Attachment>;
  const places = from.map((f) => `${f.kind} ${f.key}`).join(", ");
  // biome-ignore lint/correctness/useExhaustiveDependencies: `places` says what `from` holds
  const elsewhere = useMemo(
    () =>
      Atom.make((get) =>
        from.flatMap((f) => AsyncResult.getOrElse(get(attachmentsQuery(f.kind, f.key)), none)),
      ),
    [places],
  );
  const files = useAtomValue(elsewhere);
  const onRequest = AsyncResult.getOrElse(
    useAtomValue(attachmentsQuery("supplierRequest", requestKey)),
    none,
  );
  // Original quote files show costs and addresses: they never go to a supplier.
  const left = files.filter(
    (f, i) =>
      !f.originalQuote &&
      files.findIndex((o) => o.fileName === f.fileName && o.revision === f.revision) === i &&
      !onRequest.some((r) => r.fileName === f.fileName && r.revision === f.revision),
  );
  if (left.length === 0) return null;
  const add = async (file: Attachment) => {
    setBusy(file.id);
    const exit = await copy({
      payload: { kind: "supplierRequest", key: requestKey, ids: [file.id] },
      reactivityKeys: [attachmentsKey],
    });
    setBusy(null);
    if (Exit.isSuccess(exit)) toast.success(`${file.fileName} added to the request`);
    else toast.error(describeExit(exit));
  };
  return (
    <Panel title={title} description="Add the ones the supplier needs.">
      <DataTable
        rows={left}
        rowKey={(f) => f.id}
        label={title}
        columns={[
          {
            header: "File",
            className: fillColumn,
            cell: (f) => <OneLine fill text={fileName(f)} />,
            sort: (f) => fileName(f),
          },
          {
            header: "",
            cell: (f) => (
              <Button
                variant="outline"
                size="sm"
                disabled={busy !== null}
                aria-label={`Add ${f.fileName} to the request`}
                onClick={() => void add(f)}
              >
                {busy === f.id ? "Adding…" : "Add"}
              </Button>
            ),
          },
        ]}
      />
    </Panel>
  );
}

function RequestDocument({
  request,
  company,
  files,
  supplierAddress,
}: {
  readonly request: SupplierRequest;
  readonly company: CompanySettings | null;
  readonly files: ReadonlyArray<string>;
  readonly supplierAddress: Parameters<typeof AddressBlock>[0]["address"];
}) {
  const from = {
    name: company?.name || "RL Packaging",
    lines: company?.addressLines ?? [],
    city: company?.city ?? "",
    region: company?.region ?? "",
    postcode: company?.postcode ?? "",
    country: company?.country ?? "CA",
    phone: company?.phone ?? "",
  };
  return (
    <PrintSheet
      label={`Quote request ${request.requestNo}`}
      className="space-y-4 text-[12px]"
      // A long kit list runs on; a short request fills one page.
      onePage={request.items.length <= 3}
    >
      <Letterhead
        title="Request for quotation"
        from={
          <div className="text-muted-foreground text-[11px] leading-tight">
            <AddressBlock address={from} />
            {company?.email && <div>{company.email}</div>}
          </div>
        }
      >
        <FactList
          className="text-[12px]"
          facts={[
            ["Request no.", <span className="font-mono">{request.requestNo}</span>],
            ["Date", formatDate(businessDate(request.sentAt ?? request.createdAt))],
            ["Account", request.supplierCode],
            ...(request.replyBy ? [["Reply by", formatDate(request.replyBy)] as const] : []),
            ...(request.createdByName ? [["Buyer", request.createdByName] as const] : []),
          ]}
        />
      </Letterhead>
      <div>
        <SectionHeading>To</SectionHeading>
        <AddressBlock address={supplierAddress} empty={request.supplierName} />
        {request.supplierEmail && (
          <div className="text-muted-foreground">{request.supplierEmail}</div>
        )}
      </div>
      <div>
        <SectionHeading>Please quote for</SectionHeading>
        {request.items.length > 1 && (
          <p className="text-muted-foreground">
            {request.items.length} items, each at the quantities below it.
          </p>
        )}
      </div>
      {itemsWithBreaks(request).map(({ item, breaks }) => (
        <section key={item.seq} aria-label={`Item ${item.seq}`} className="break-inside-avoid">
          <p className="font-medium">
            {request.items.length > 1 && <span className="font-mono">{item.seq}. </span>}
            {item.specNo && <span className="font-mono">{item.specNo} </span>}
            {printedDescription(item.description)}
          </p>
          <p className="text-muted-foreground mb-2">{requestItemDetails(item).join(" · ")}</p>
          {item.details !== null && item.details.grade === null && (
            <p className="text-warning-ink mb-2 print:hidden" role="note">
              This item has no board on file, so the request doesn't say which: put it in the notes,
              or choose the item's board first.
            </p>
          )}
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-foreground border-b-2 text-[11px] tracking-[0.04em] uppercase">
                <th className="py-1 pr-2 font-semibold">#</th>
                <th className="py-1 pr-2 text-right font-semibold">Quantity</th>
                <th className="w-48 py-1 text-right font-semibold">Your price</th>
              </tr>
            </thead>
            <tbody>
              {breaks.map((b) => (
                <tr key={b.seq} className="border-foreground/20 border-b">
                  <td className="py-3 pr-2 font-mono">{b.seq}</td>
                  <td className="py-3 pr-2 text-right tabular">{requestQuantity(item, b)}</td>
                  <td className="py-3 text-right">
                    ______________ {pricedPerWords(b.priceUnitCode)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
      {request.notes && (
        <div>
          <SectionHeading>Notes</SectionHeading>
          <p className="whitespace-pre-line">{request.notes}</p>
        </div>
      )}
      {files.length > 0 && (
        <div>
          <SectionHeading>Drawings and files with this request</SectionHeading>
          <p>{files.join(", ")}</p>
        </div>
      )}
      <p className="text-muted-foreground border-foreground/30 border-t pt-2 text-[11px]">
        Please quote request {request.requestNo} with your prices
        {request.replyBy ? ` by ${formatDate(request.replyBy)}` : ""}.
      </p>
    </PrintSheet>
  );
}

/** Where the request stands, and the supplier's reply (screen only). */
function RequestStatus({
  request,
  onCancel,
}: {
  readonly request: SupplierRequest;
  readonly onCancel: () => void;
}) {
  const { canCall } = useAccess();
  const canReply = request.status !== "cancelled" && canCall("recordSupplierRequestReply");
  const canCancel = request.status !== "cancelled" && canCall("cancelSupplierRequest");
  return (
    <div className="print:hidden">
      <Panel
        title={
          <span className="flex items-center gap-2">
            Request <StatusBadge status={request.status} />
          </span>
        }
        description={
          request.sentAt
            ? `Sent ${dateTime(request.sentAt)}${request.sentMethod ? ` by ${sendMethodLabels[request.sentMethod].toLowerCase()}` : ""}${request.sentTo ? ` to ${request.sentTo}` : ""}${request.sentByName ? ` (${request.sentByName})` : ""}`
            : "Not sent yet"
        }
        action={
          canCancel && (
            <Button variant="outline" size="sm" onClick={onCancel}>
              <BanIcon />
              Cancel request
            </Button>
          )
        }
      >
        {request.quoteNo !== null && canCall("getQuote") && (
          <p className="mb-3 text-sm">
            For quote{" "}
            <Link
              to="/quotes/$quoteNo"
              params={{ quoteNo: String(request.quoteNo) }}
              className="font-mono font-medium underline-offset-4 hover:underline"
            >
              {request.quoteReference}
            </Link>
          </p>
        )}
        {request.orders.length > 0 && (
          <p className="mb-3 text-sm">
            Ordered at these prices: <OrdersRaised orders={request.orders} />
          </p>
        )}
        {canReply ? (
          <ReplyForm request={request} />
        ) : request.repliedOn ? (
          <ReplySummary request={request} />
        ) : null}
      </Panel>
    </div>
  );
}

function ReplySummary({ request }: { readonly request: SupplierRequest }) {
  return (
    <p className="text-sm">
      Replied {request.repliedOn && formatDate(request.repliedOn)}
      {request.replyNote ? `: ${request.replyNote}` : ""}
    </p>
  );
}

/** A price as a supplier writes one, "$1,250.50" included; null when it isn't one. */
const typedPrice = (text: string): number | null => {
  const match = /^\$?\s*(\d+|\d{1,3}(?:,\d{3})+)?(\.\d*)?$/.exec(text);
  if (!match || !(match[1] || (match[2] && match[2].length > 1))) return null;
  return Number(`${(match[1] ?? "0").replaceAll(",", "")}${match[2] ?? ""}`);
};

function ReplyForm({ request }: { readonly request: SupplierRequest }) {
  const id = useId();
  const reply = useAtomSet(recordSupplierRequestReplyAtom, { mode: "promiseExit" });
  const currency = useSupplierCurrency(request.supplierCode);
  const [prices, setPrices] = useState<Record<number, string>>(() =>
    Object.fromEntries(request.breaks.map((b) => [b.seq, b.price === null ? "" : String(b.price)])),
  );
  const [repliedOn, setRepliedOn] = useState(request.repliedOn ?? todayIso());
  const [note, setNote] = useState(request.replyNote);
  const [busy, setBusy] = useState(false);
  const typed = request.breaks.flatMap((b) => {
    const text = (prices[b.seq] ?? "").trim();
    return text === "" ? [] : [{ quantity: b.quantity, seq: b.seq, price: typedPrice(text) }];
  });
  return (
    <form
      aria-label="Supplier's reply"
      className="grid gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (typed.length === 0) {
          toast.error("Enter the price for at least one quantity");
          return;
        }
        const entered: Array<{ seq: number; price: number }> = [];
        for (const { quantity, seq, price } of typed) {
          if (price === null) {
            toast.error(`The price at ${formatNumber(quantity)} can't be read`, {
              description: "Type it as a number, like 1.25. Nothing has been saved.",
            });
            return;
          }
          entered.push({ seq, price });
        }
        setBusy(true);
        const exit = await reply({
          payload: {
            requestNo: request.requestNo,
            prices: entered,
            repliedOn: repliedOn as IsoDate,
            ...(note.trim() ? { note: note.trim() } : {}),
          },
          reactivityKeys: [supplierRequestsKey],
        });
        setBusy(false);
        if (Exit.isSuccess(exit)) {
          toast.success("Reply saved");
          return;
        }
        toast.error("Couldn't save the reply", { description: describeExit(exit) });
      }}
    >
      <div className="text-sm font-medium">
        {request.repliedOn ? "The supplier's prices" : "Enter the supplier's prices"}
      </div>
      {itemsWithBreaks(request).map(({ item, breaks }) => (
        <fieldset key={item.seq} className="grid gap-2">
          <legend className={request.items.length > 1 ? "mb-1 text-sm" : "sr-only"}>
            {item.seq}. {requestItemName(item)}
          </legend>
          <div className="grid gap-3 sm:grid-cols-4">
            {breaks.map((b) => (
              <div key={b.seq} className="grid gap-1.5">
                <Label htmlFor={`${id}-${b.seq}`}>
                  Price at {formatNumber(b.quantity)}, {currencySign(currency.currencyCode)}{" "}
                  {pricedPerWords(b.priceUnitCode)}
                </Label>
                <PriceInput
                  twin={cadTwin(currency)}
                  id={`${id}-${b.seq}`}
                  inputMode="decimal"
                  value={prices[b.seq] ?? ""}
                  onChange={(e) => setPrices((p) => ({ ...p, [b.seq]: e.target.value }))}
                />
              </div>
            ))}
          </div>
        </fieldset>
      ))}
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr_auto] sm:items-end">
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-on`}>Replied on</Label>
          <Input
            id={`${id}-on`}
            type="date"
            value={repliedOn}
            onChange={(e) => setRepliedOn(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-note`}>Note</Label>
          <Input id={`${id}-note`} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Save reply
        </Button>
      </div>
    </form>
  );
}

function DialogShell({
  title,
  description,
  onClose,
  wide = false,
  children,
}: {
  readonly title: string;
  readonly description: string;
  readonly onClose: () => void;
  readonly wide?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={wide ? "max-h-[90vh] overflow-y-auto sm:max-w-lg" : "sm:max-w-md"}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function MarkSentDialog({
  request,
  onClose,
}: {
  readonly request: SupplierRequest;
  readonly onClose: () => void;
}) {
  const id = useId();
  const mark = useAtomSet(recordSupplierRequestSentAtom, { mode: "promiseExit" });
  const [method, setMethod] = useState<PurchaseOrderSendMethod>("email");
  const [sentTo, setSentTo] = useState(request.supplierEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <DialogShell
      title={`Mark request ${request.requestNo} as sent`}
      description={`Record how it went to ${endOn(request.supplierName)}`}
      onClose={onClose}
    >
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const exit = await mark({
            payload: {
              requestNo: request.requestNo,
              method,
              ...(sentTo.trim() ? { sentTo: sentTo.trim() } : {}),
            },
            reactivityKeys: [supplierRequestsKey],
          });
          setBusy(false);
          if (Exit.isSuccess(exit)) {
            toast.success(`Request ${request.requestNo} marked sent`);
            onClose();
            return;
          }
          setError(describeExit(exit));
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-method`}>How</Label>
          <Select value={method} onValueChange={(v) => setMethod(v as PurchaseOrderSendMethod)}>
            <SelectTrigger id={`${id}-method`} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(sendMethodLabels) as Array<PurchaseOrderSendMethod>).map((m) => (
                <SelectItem key={m} value={m}>
                  {sendMethodLabels[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-to`}>To</Label>
          <Input id={`${id}-to`} value={sentTo} onChange={(e) => setSentTo(e.target.value)} />
        </div>
        {error && (
          <p
            role="alert"
            className="bg-critical-soft text-critical-ink rounded-lg px-3 py-2 text-sm"
          >
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy && <Loader2Icon className="animate-spin" />}
            Mark as sent
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}

/** The same request to more suppliers, each a draft of its own to send. */
function AskOthersDialog({
  request,
  asked,
  onClose,
}: {
  readonly request: SupplierRequest;
  readonly asked: ReadonlyArray<SupplierRequest>;
  readonly onClose: () => void;
}) {
  const id = useId();
  const ask = useAtomSet(askOtherSuppliersAtom, { mode: "promiseExit" });
  const without = asked.filter((r) => r.status !== "cancelled").map((r) => r.supplierCode);
  const [codes, setCodes] = useState<ReadonlyArray<string>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <DialogShell
      title="Ask other suppliers"
      description={`Each gets a request of its own for the same things as ${request.requestNo}, to look over and send. Their prices are compared side by side.`}
      onClose={onClose}
    >
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (codes.length === 0) return setError("Choose at least one supplier.");
          setBusy(true);
          setError(null);
          const exit = await ask({
            payload: { requestNo: request.requestNo, supplierCodes: [...codes] },
            reactivityKeys: [supplierRequestsKey],
          });
          setBusy(false);
          if (Exit.isFailure(exit)) return setError(describeExit(exit));
          toast.success(
            exit.value.length === 1
              ? `Request ${exit.value[0]!.requestNo} made`
              : `Requests ${exit.value.map((r) => r.requestNo).join(", ")} made`,
            { description: "Open each one to send it." },
          );
          onClose();
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-others`}>Suppliers to ask</Label>
          <SupplierList
            id={`${id}-others`}
            value={codes}
            onChange={setCodes}
            without={without}
            most={Math.max(MAX_REQUEST_SUPPLIERS - without.length, 0)}
            placeholder={codes.length === 0 ? "Choose a supplier" : "Add another supplier"}
          />
        </div>
        {error && (
          <p
            role="alert"
            className="bg-critical-soft text-critical-ink rounded-lg px-3 py-2 text-sm"
          >
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy && <Loader2Icon className="animate-spin" />}
            Make {codes.length > 1 ? `${codes.length} requests` : "request"}
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}

function EditDialog({
  request,
  otherDrafts,
  onClose,
}: {
  readonly request: SupplierRequest;
  /** How many other suppliers' requests for the same things can still be changed. */
  readonly otherDrafts: number;
  readonly onClose: () => void;
}) {
  const id = useId();
  const update = useAtomSet(updateSupplierRequestAtom, { mode: "promiseExit" });
  const [items, setItems] = useState<Array<ItemDraft>>(() => draftsOf(request));
  const [replyBy, setReplyBy] = useState(request.replyBy ?? "");
  const [notes, setNotes] = useState(request.notes);
  const [changeOthers, setChangeOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <DialogShell
      title={`Edit request ${request.requestNo}`}
      description="A request can be changed until it is sent."
      onClose={onClose}
      wide
    >
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const checked = itemsToSend(items);
          if ("error" in checked) return setError(checked.error);
          setBusy(true);
          const exit = await update({
            payload: {
              requestNo: request.requestNo,
              notes: notes.trim(),
              replyBy: replyBy ? (replyBy as IsoDate) : null,
              items: checked.items,
              ...(otherDrafts > 0 && changeOthers ? { otherDrafts: true } : {}),
            },
            reactivityKeys: [supplierRequestsKey],
          });
          setBusy(false);
          if (Exit.isSuccess(exit)) {
            toast.success("Request saved");
            onClose();
            return;
          }
          setError(describeExit(exit));
        }}
      >
        <RequestItemsEditor items={items} onChange={setItems} />
        <div className="grid gap-1.5 sm:w-40">
          <Label htmlFor={`${id}-reply`}>Reply by</Label>
          <Input
            id={`${id}-reply`}
            type="date"
            value={replyBy}
            onChange={(e) => setReplyBy(e.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-notes`}>Notes for the supplier</Label>
          <Textarea
            id={`${id}-notes`}
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </div>
        {otherDrafts > 0 && (
          <div className="flex items-center gap-2">
            <Checkbox
              id={`${id}-others`}
              checked={changeOthers}
              onCheckedChange={(checked) => setChangeOthers(checked === true)}
            />
            <Label htmlFor={`${id}-others`} className="font-normal">
              Change the{" "}
              {otherDrafts === 1
                ? "other supplier's request"
                : `${otherDrafts} other suppliers' requests`}{" "}
              not sent yet too
            </Label>
          </div>
        )}
        {error && (
          <p
            role="alert"
            className="bg-critical-soft text-critical-ink rounded-lg px-3 py-2 text-sm"
          >
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy && <Loader2Icon className="animate-spin" />}
            Save
          </Button>
        </DialogFooter>
      </form>
    </DialogShell>
  );
}

function CancelDialog({
  request,
  onClose,
}: {
  readonly request: SupplierRequest;
  readonly onClose: () => void;
}) {
  const cancel = useAtomSet(cancelSupplierRequestAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  return (
    <DialogShell
      title={`Cancel request ${request.requestNo}?`}
      description="It is kept, marked cancelled. Tell the supplier if it has gone to them."
      onClose={onClose}
    >
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Keep request
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const exit = await cancel({
              payload: { requestNo: request.requestNo },
              reactivityKeys: [supplierRequestsKey],
            });
            setBusy(false);
            if (Exit.isSuccess(exit)) {
              toast.success(`Request ${request.requestNo} cancelled`);
              onClose();
              return;
            }
            toast.error("Couldn't cancel it", { description: describeExit(exit) });
          }}
        >
          Cancel request
        </Button>
      </DialogFooter>
    </DialogShell>
  );
}
