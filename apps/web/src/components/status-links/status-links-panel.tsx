import { useAtomSet, useAtomValue } from "@effect/atom-react";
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
import { KeepOpen } from "@/components/confirm";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { addDays, dateTime, formatDate, todayIso } from "@/lib/format";
import {
  createStatusLinkAtom,
  replaceStatusLinkAtom,
  revokeStatusLinkAtom,
  statusLinksKey,
  statusLinksQuery,
  statusLinkUrl,
} from "@/rpc/status-links";

/**
 * Customer status links for a sales order, or for all of a customer's open orders: a page
 * under `/s/` the customer opens without signing in (docs/auth.md). Staff create a link, copy
 * it into their own email, and revoke it when it should stop working. The full link is shown
 * once; only a hash of it is kept. A lost link is replaced: the old one is revoked and a new
 * one shown, in one step.
 */

const stateTone: Record<StatusLink["state"], Tone> = {
  active: "success",
  revoked: "neutral",
  expired: "neutral",
};
const stateLabel: Record<StatusLink["state"], string> = {
  active: "Active",
  revoked: "Revoked",
  expired: "Expired",
};

const EXPIRY_CHOICES = [
  { value: "never", label: "Never expires", days: null },
  { value: "30", label: "30 days", days: 30 },
  { value: "90", label: "90 days", days: 90 },
  { value: "365", label: "1 year", days: 365 },
] as const;

/** Left out for staff who can't see status links (`listStatusLinks`). */
export function StatusLinksPanel({ scope }: { readonly scope: StatusLinkScope }) {
  const { canCall } = useAccess();
  if (!canCall("listStatusLinks")) return null;
  return (
    <LinksPanel
      scope={scope}
      canCreate={canCall("createStatusLink")}
      canRevoke={canCall("revokeStatusLink")}
      canReplace={canCall("replaceStatusLink")}
    />
  );
}

function LinksPanel({
  scope,
  canCreate,
  canRevoke,
  canReplace,
}: {
  readonly scope: StatusLinkScope;
  readonly canCreate: boolean;
  readonly canRevoke: boolean;
  readonly canReplace: boolean;
}) {
  const result = useAtomValue(statusLinksQuery(scope));
  const [creating, setCreating] = useState(false);
  const forOrder = scope.orderNo !== undefined;
  return (
    <Panel
      title="Customer status link"
      description={
        forOrder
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
                <LinkRow key={link.id} link={link} canRevoke={canRevoke} canReplace={canReplace} />
              ))}
            </ul>
          ),
        )
        .render()}
      <CreateLinkDialog scope={scope} open={creating} onOpenChange={setCreating} />
    </Panel>
  );
}

function LinkRow({
  link,
  canRevoke,
  canReplace,
}: {
  readonly link: StatusLink;
  readonly canRevoke: boolean;
  readonly canReplace: boolean;
}) {
  const [revoking, setRevoking] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const active = link.state === "active";
  return (
    <li className="space-y-1 py-2.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="flex min-w-0 items-center gap-2">
          <LinkIcon className="text-muted-foreground size-3.5 shrink-0" />
          <span className="shrink-0 font-mono text-[12.5px]">/s/{link.tokenHint}…</span>
          <StatusBadge tone={stateTone[link.state]}>{stateLabel[link.state]}</StatusBadge>
          {link.allowRequests && <StatusBadge tone="info">Takes requests</StatusBadge>}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {active && canReplace && (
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
          {active && canRevoke && (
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
      {active && canReplace && (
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
}: {
  readonly scope: StatusLinkScope;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const create = useAtomSet(createStatusLinkAtom, { mode: "promiseExit" });
  const [expiry, setExpiry] = useState<string>("90");
  const [allowRequests, setAllowRequests] = useState(false);
  const [pending, setPending] = useState(false);
  const [url, setUrl] = useState<string | null>(null);

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      setUrl(null);
      setAllowRequests(false);
    }
  };

  const submit = async () => {
    setPending(true);
    const days = EXPIRY_CHOICES.find((c) => c.value === expiry)?.days ?? null;
    const exit = await create({
      payload: {
        ...scope,
        ...(days !== null ? { expiresOn: addDays(todayIso(), days) as IsoDate } : {}),
        ...(allowRequests ? { allowRequests: true } : {}),
      },
      reactivityKeys: [statusLinksKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      setUrl(statusLinkUrl(exit.value.token));
      return;
    }
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    toast.error("Couldn't create the link", {
      description:
        error?._tag === "InvalidState"
          ? `The ${error.message}.`
          : error?._tag === "NotFound"
            ? "It no longer exists."
            : undefined,
    });
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <KeepOpen while={pending} />
        {url === null ? (
          <>
            <DialogHeader>
              <DialogTitle>New customer status link</DialogTitle>
              <DialogDescription>
                Anyone with the link sees{" "}
                {scope.orderNo !== undefined
                  ? `order ${scope.orderNo}`
                  : "this customer's open orders"}
                : what was ordered, what has shipped and when the rest should ship. No prices.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-2">
              <Label htmlFor="status-link-expiry">Stops working</Label>
              <Select value={expiry} onValueChange={setExpiry}>
                <SelectTrigger id="status-link-expiry" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EXPIRY_CHOICES.map((c) => (
                    <SelectItem key={c.value} value={c.value}>
                      {c.days === null
                        ? c.label
                        : `After ${c.label} (${formatDate(addDays(todayIso(), c.days))})`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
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
            <DialogFooter>
              <Button variant="outline" onClick={() => close(false)} disabled={pending}>
                Cancel
              </Button>
              <Button onClick={submit} disabled={pending}>
                {pending ? "Creating…" : "Create link"}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <NewLinkToCopy url={url} onDone={() => close(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * The one moment the full link can be copied: after creating or replacing a link. RL One keeps
 * only a hash of it, so it can't be shown again.
 */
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
      <DialogHeader>
        <DialogTitle>Copy the link now</DialogTitle>
        <DialogDescription>
          {replaced
            ? "The old link has stopped working. Paste this new one into your email to the customer."
            : "Paste it into your email to the customer."}
        </DialogDescription>
      </DialogHeader>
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
      <DialogFooter>
        <Button variant="outline" onClick={onDone}>
          Done
        </Button>
      </DialogFooter>
    </>
  );
}

/** Revokes a link and makes its successor in one step, then shows the new link to copy. */
function ReplaceDialog({
  link,
  open,
  onOpenChange,
}: {
  readonly link: StatusLink;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const replace = useAtomSet(replaceStatusLinkAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) setUrl(null);
  };
  const confirm = async () => {
    setPending(true);
    const exit = await replace({ payload: { id: link.id }, reactivityKeys: [statusLinksKey] });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      setUrl(statusLinkUrl(exit.value.token));
      return;
    }
    const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
    toast.error("Couldn't replace the link", {
      description:
        error?._tag === "InvalidState"
          ? `The ${error.message}.`
          : error?._tag === "NotFound"
            ? "It no longer exists."
            : describeCause(exit.cause),
    });
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        {url === null ? (
          <>
            <DialogHeader>
              <DialogTitle>Replace this link?</DialogTitle>
              <DialogDescription>
                The old link, <span className="font-mono">/s/{link.tokenHint}…</span>, stops working
                straight away: anyone who opens it, the customer included, will see that it is no
                longer valid. You get a new link to copy and send them, which{" "}
                {link.expiresOn
                  ? `works until the same last day (${formatDate(link.expiresOn)})`
                  : "never expires, like the old one"}
                {link.allowRequests ? " and still takes requests" : ""}.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => close(false)} disabled={pending}>
                Keep link
              </Button>
              <Button onClick={confirm} disabled={pending}>
                {pending ? "Replacing…" : "Replace link"}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <NewLinkToCopy url={url} replaced onDone={() => close(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function RevokeDialog({
  link,
  open,
  onOpenChange,
}: {
  readonly link: StatusLink;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const revoke = useAtomSet(revokeStatusLinkAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const confirm = async () => {
    setPending(true);
    const exit = await revoke({ payload: { id: link.id }, reactivityKeys: [statusLinksKey] });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success("Link revoked");
      onOpenChange(false);
      return;
    }
    toast.error("Couldn't revoke the link", { description: describeCause(exit.cause) });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Revoke this link?</DialogTitle>
          <DialogDescription>
            Anyone who opens <span className="font-mono">/s/{link.tokenHint}…</span> will see that
            it is no longer valid. This can't be undone. If the customer still needs a link, use
            Replace link instead.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={pending}>
            Keep link
          </Button>
          <Button variant="destructive" onClick={confirm} disabled={pending}>
            {pending ? "Revoking…" : "Revoke link"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
