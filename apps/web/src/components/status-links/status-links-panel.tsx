import { useAtomValue } from "@effect/atom-react";
import type { IsoDate, StatusLink, StatusLinkScope } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  CheckIcon,
  CopyIcon,
  LinkIcon,
  PlusIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Panel, StatusBadge, type Tone } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { KeepOpen } from "@/components/confirm";
import { DialogButtons, DialogHead, type DialogProps } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { addDays, dateTime, formatDate, todayIso } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import {
  createStatusLinkAtom,
  replaceStatusLinkAtom,
  revokeStatusLinkAtom,
  statusLinksKey,
  statusLinksQuery,
  statusLinkUrl,
} from "@/rpc/status-links";

/**
 * Customer status links for a sales order, or for all of a customer's open orders: a page under
 * `/s/` the customer opens without signing in (docs/auth.md). Only a hash of a link is kept, so
 * the whole of it is shown once; a lost one is replaced.
 */

const STATE: Record<StatusLink["state"], readonly [tone: Tone, label: string]> = {
  active: ["success", "Active"],
  revoked: ["neutral", "Revoked"],
  expired: ["neutral", "Expired"],
};

const NEVER = "never";
/** Days a link works, and how that is said. */
const EXPIRY_CHOICES = [
  ["30", "30 days"],
  ["90", "90 days"],
  ["365", "1 year"],
] as const;
const expiresOn = (days: string) => addDays(todayIso(), Number(days)) as IsoDate;

/** `useSave`'s `say`: a toast of what failed, with why under it. */
const toasted =
  (title: string, why: (exit: Exit.Exit<unknown, unknown>) => string | null) =>
  (exit: Exit.Exit<unknown, unknown>) => {
    toast.error(title, { description: why(exit) ?? undefined });
    return null;
  };

/** What changed about the link or its order meanwhile; null for any other failure. */
const overtaken = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) return null;
  const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause)) as
    | { readonly _tag?: string; readonly message?: string }
    | undefined;
  if (error?._tag === "InvalidState") return `The ${error.message}.`;
  return error?._tag === "NotFound" ? "It no longer exists." : null;
};

/** Left out for staff who can't see status links (`listStatusLinks`). */
export function StatusLinksPanel({ scope }: { readonly scope: StatusLinkScope }) {
  return useAccess().canCall("listStatusLinks") && <LinksPanel scope={scope} />;
}

function LinksPanel({ scope }: { readonly scope: StatusLinkScope }) {
  const canCreate = useAccess().canCall("createStatusLink");
  const result = useAtomValue(statusLinksQuery(scope));
  const [creating, setCreating] = useState(false);
  return (
    <Panel
      title="Customer status link"
      description={
        scope.orderNo !== undefined
          ? "A page the customer opens without signing in: progress, shipments and ETA. No prices."
          : "One page with every open order of this customer: progress, shipments and ETA. No prices."
      }
      action={
        canCreate && (
          <Button
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            onClick={() => setCreating(true)}
          >
            <PlusIcon />
            New link
          </Button>
        )
      }
    >
      {AsyncResult.builder(result)
        .onInitial(() => <Skeleton className="h-9 w-full" />)
        .onFailure(() => <p className="text-muted-foreground text-sm">Couldn't load the links.</p>)
        .onSuccess((links) =>
          links.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {canCreate ? "No links yet. Create one to send the customer." : "No links yet."}
            </p>
          ) : (
            <ul className="divide-border/70 -my-2 divide-y" aria-label="Status links">
              {links.map((link) => (
                <LinkRow key={link.id} link={link} />
              ))}
            </ul>
          ),
        )
        .render()}
      <CreateLinkDialog scope={scope} open={creating} onOpenChange={setCreating} />
    </Panel>
  );
}

function LinkRow({ link }: { readonly link: StatusLink }) {
  const { canCall } = useAccess();
  const [revoking, setRevoking] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const [tone, state] = STATE[link.state];
  const canRevoke = link.state === "active" && canCall("revokeStatusLink");
  const canReplace = link.state === "active" && canCall("replaceStatusLink");
  return (
    <li className="space-y-1 py-2.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="flex min-w-0 items-center gap-2">
          <LinkIcon className="text-muted-foreground size-3.5 shrink-0" />
          <span className="shrink-0 font-mono text-[12.5px]">/s/{link.tokenHint}…</span>
          <StatusBadge tone={tone}>{state}</StatusBadge>
          {link.allowRequests && <StatusBadge tone="info">Takes requests</StatusBadge>}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {canReplace && (
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              onClick={() => setReplacing(true)}
            >
              <RefreshCwIcon />
              Replace link
            </Button>
          )}
          {canRevoke && (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground h-7 text-xs"
              onClick={() => setRevoking(true)}
            >
              Revoke
            </Button>
          )}
        </span>
      </div>
      <p className="text-muted-foreground text-xs">
        Created {formatDate(link.createdAt)}
        {link.createdBy && <> by {link.createdBy}</>}
        {" · "}
        {link.expiresOn ? `Expires after ${formatDate(link.expiresOn)}` : "No expiry"}
      </p>
      <p className="text-muted-foreground text-xs">
        {link.viewCount > 0
          ? `Opened ${link.viewCount} time${link.viewCount === 1 ? "" : "s"}, last ${dateTime(link.lastViewedAt)}`
          : "Not opened yet"}
        {link.revokedAt && (
          <>
            {" · "}Revoked {dateTime(link.revokedAt)}
            {link.revokedBy && <> by {link.revokedBy}</>}
          </>
        )}
      </p>
      {canReplace && (
        <p className="text-muted-foreground text-xs">
          The full link is shown only when it is made. Lost it, or need to send it again? Replace
          link gives you a new one to copy.
        </p>
      )}
      <RevokeDialog link={link} open={revoking} onOpenChange={setRevoking} />
      <ReplaceDialog link={link} open={replacing} onOpenChange={setReplacing} />
    </li>
  );
}

function CreateLinkDialog({
  scope,
  open,
  onOpenChange,
}: DialogProps & { readonly scope: StatusLinkScope }) {
  const create = useSave(
    createStatusLinkAtom,
    [statusLinksKey],
    toasted("Couldn't create the link", overtaken),
  );
  const [expiry, setExpiry] = useState<string>("90");
  const [allowRequests, setAllowRequests] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      setUrl(null);
      setAllowRequests(false);
    }
  };

  const submit = async () => {
    const made = await create.run({
      ...scope,
      ...(expiry === NEVER ? {} : { expiresOn: expiresOn(expiry) }),
      ...(allowRequests ? { allowRequests: true } : {}),
    });
    if (made) setUrl(statusLinkUrl(made.value.token));
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <KeepOpen while={create.busy} />
        {url === null ? (
          <>
            <DialogHead title="New customer status link">
              Anyone with the link sees{" "}
              {scope.orderNo !== undefined
                ? `order ${scope.orderNo}`
                : "this customer's open orders"}
              : what was ordered, what has shipped and when the rest should ship. No prices.
            </DialogHead>
            <Labelled id="status-link-expiry" label="Stops working">
              <Choice
                value={expiry}
                onChange={setExpiry}
                options={[
                  [NEVER, "Never expires"],
                  ...EXPIRY_CHOICES.map(
                    ([days, label]) =>
                      [days, `After ${label} (${formatDate(expiresOn(days))})`] as const,
                  ),
                ]}
                id="status-link-expiry"
                className="w-full"
              />
            </Labelled>
            {scope.customerCode !== undefined && (
              <div className="flex items-start gap-2.5">
                <Checkbox
                  id="status-link-requests"
                  checked={allowRequests}
                  onCheckedChange={(next) => setAllowRequests(next === true)}
                  className="mt-0.5"
                />
                <div className="grid gap-0.5">
                  <Label htmlFor="status-link-requests">Let them send requests</Label>
                  <p className="text-muted-foreground text-xs">
                    The customer can ask for a quote, or to repeat an item they have ordered before,
                    from the page. Requests wait on Customer requests for someone to accept or
                    decline them.
                  </p>
                </div>
              </div>
            )}
            <DialogButtons
              onCancel={() => close(false)}
              locked={create.busy}
              save={create.busy ? "Creating…" : "Create link"}
              disabled={create.busy}
              onSave={submit}
            />
          </>
        ) : (
          <NewLinkToCopy url={url} onDone={() => close(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The one moment the full link can be copied. */
function NewLinkToCopy({
  url,
  replaced = false,
  onDone,
}: {
  readonly url: string;
  readonly replaced?: boolean;
  readonly onDone: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy", { description: "Select the link and copy it by hand." });
    }
  };
  return (
    <>
      <DialogHead title="Copy the link now">
        {replaced
          ? "The old link has stopped working. Paste this new one into your email to the customer."
          : "Paste it into your email to the customer."}
      </DialogHead>
      <Alert role="note">
        <TriangleAlertIcon />
        <AlertTitle>This is the only time the full link is shown</AlertTitle>
        <AlertDescription>
          RL One keeps a scrambled copy that can't be turned back into the link. If it is lost
          later, use Replace link on this panel to get a new one.
        </AlertDescription>
      </Alert>
      <div className="flex gap-2">
        <Input
          readOnly
          value={url}
          aria-label="Status link"
          className="font-mono text-xs"
          onFocus={(e) => e.currentTarget.select()}
        />
        <Button onClick={copy} className="shrink-0">
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? "Copied" : "Copy link"}
        </Button>
      </div>
      <DialogButtons onCancel={onDone} cancel="Done" />
    </>
  );
}

/** Revokes a link and makes its successor in one step, then shows the new link to copy. */
function ReplaceDialog({ link, open, onOpenChange }: DialogProps & { readonly link: StatusLink }) {
  const replace = useSave(
    replaceStatusLinkAtom,
    [statusLinksKey],
    toasted("Couldn't replace the link", (exit) => overtaken(exit) ?? describeExit(exit)),
  );
  const [url, setUrl] = useState<string | null>(null);
  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) setUrl(null);
  };
  const confirm = async () => {
    const made = await replace.run({ id: link.id });
    if (made) setUrl(statusLinkUrl(made.value.token));
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        {url === null ? (
          <>
            <DialogHead title="Replace this link?">
              The old link, <span className="font-mono">/s/{link.tokenHint}…</span>, stops working
              straight away: anyone who opens it, the customer included, will see that it is no
              longer valid. You get a new link to copy and send them, which{" "}
              {link.expiresOn
                ? `works until the same last day (${formatDate(link.expiresOn)})`
                : "never expires, like the old one"}
              {link.allowRequests ? " and still takes requests" : ""}.
            </DialogHead>
            <DialogButtons
              onCancel={() => close(false)}
              locked={replace.busy}
              cancel="Keep link"
              save={replace.busy ? "Replacing…" : "Replace link"}
              disabled={replace.busy}
              onSave={confirm}
            />
          </>
        ) : (
          <NewLinkToCopy url={url} replaced onDone={() => close(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RevokeDialog({ link, open, onOpenChange }: DialogProps & { readonly link: StatusLink }) {
  const revoke = useSave(
    revokeStatusLinkAtom,
    [statusLinksKey],
    toasted("Couldn't revoke the link", describeExit),
  );
  const confirm = async () => {
    if (!(await revoke.run({ id: link.id }))) return;
    toast.success("Link revoked");
    onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHead title="Revoke this link?">
          Anyone who opens <span className="font-mono">/s/{link.tokenHint}…</span> will see that it
          is no longer valid. This can't be undone. If the customer still needs a link, use Replace
          link instead.
        </DialogHead>
        <DialogButtons
          onCancel={() => onOpenChange(false)}
          locked={revoke.busy}
          cancel="Keep link"
          save={revoke.busy ? "Revoking…" : "Revoke link"}
          destructive
          disabled={revoke.busy}
          onSave={confirm}
        />
      </DialogContent>
    </Dialog>
  );
}
