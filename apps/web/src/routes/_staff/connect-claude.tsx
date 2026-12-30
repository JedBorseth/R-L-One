import { createFileRoute } from "@tanstack/react-router";
import { CheckIcon, CopyIcon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { toast } from "sonner";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getConnectClaude } from "@/server/connect-claude";

/**
 * How to add RL One to Claude as a custom connector (the `/mcp` endpoint), so Claude can look
 * things up in RL One as the person using it. Staging only says to use production: a
 * connector pointed at staging would read made-up data and confuse people.
 */
export const Route = createFileRoute("/_staff/connect-claude")({
  loader: () => getConnectClaude(),
  component: ConnectClaudePage,
});

function ConnectClaudePage() {
  const { available, connectorUrl } = Route.useLoaderData();
  return (
    <Page width="narrow">
      <PageHeader
        title="Connect Claude"
        description="Let Claude look things up in RL One for you: orders, jobs, stock and more, as you."
      />
      {available ? (
        <>
          <Panel
            title="Connector URL"
            description="Paste this into Claude when it asks for the connector's URL."
          >
            <CopyField label="Connector URL" value={connectorUrl} />
          </Panel>
          <Panel title="Claude for Team or Enterprise">
            <Steps>
              <Step>
                <strong>Once, an Owner of the Claude organization</strong> adds RL One: Organization
                settings → Connectors → Add → Custom → Web. Name it RL One, paste the URL above,
                then Add. If Claude offers itself as the identity source and asks for a trusted
                issuer in RL One, click Change and let RL One sign people in instead: RL One takes
                no trusted issuers.
              </Step>
              <Step>
                <strong>Then each person</strong> connects their own account: Settings → Connectors
                → RL One → Connect. Sign in with your Microsoft account if asked, check the page RL
                One shows you, then Allow.
              </Step>
            </Steps>
          </Panel>
          <Panel title="Claude Pro or Max (your own plan)">
            <Steps>
              <Step>
                Settings → Connectors → Add custom connector. Name it RL One, paste the URL above,
                then Add.
              </Step>
              <Step>Connect, sign in with your Microsoft account if asked, then Allow.</Step>
            </Steps>
          </Panel>
          <Panel title="Claude Code">
            <Steps>
              <Step>
                Add RL One from a terminal:
                <CopyField
                  label="Command to add RL One to Claude Code"
                  value={`claude mcp add --transport http rl-one ${connectorUrl}`}
                  mono
                />
              </Step>
              <Step>
                In Claude Code, type <Code>/mcp</Code>, pick rl-one and choose Authenticate. Your
                browser opens RL One: sign in, then Allow.
              </Step>
            </Steps>
          </Panel>
          <Panel title="What Claude can and can't do">
            <ul className="grid list-disc gap-2 pl-5 text-sm">
              <li>
                Ask it “What needs my attention today?” for your follow-ups, overdue jobs, board
                shortages, deliveries at risk and late purchase orders, or ask about any customer,
                order, job or item.
              </li>
              <li>
                If you let it when you connect, it can do most of what you can: raise a complaint
                from a customer's email and keep the email on it, comment on a record, enter an
                order, move the plan. Claude asks you before each change, and History shows it as
                you, “via AI MCP”.
              </li>
              <li>
                Some things stay on screen: deleting, approvals, sending to customers, issuing or
                crediting invoices, and who may use RL One.
              </li>
              <li>
                It acts as you, with your permissions: it sees and changes only what your roles let
                you. Prices, costs and contact details are hidden from it exactly where RL One hides
                them from you on screen.
              </li>
              <li>What it reads from RL One becomes part of your chat with Claude.</li>
            </ul>
          </Panel>
          <Panel title="Disconnecting">
            <ul className="grid list-disc gap-2 pl-5 text-sm">
              <li>
                In Claude: Settings → Connectors → RL One → Disconnect. Claude can't read RL One for
                you again until you connect and Allow again.
              </li>
              <li>
                In Claude Code: <Code>claude mcp remove rl-one</Code>.
              </li>
            </ul>
          </Panel>
        </>
      ) : (
        <Panel title="Only on production">
          <p className="text-sm">
            This is staging, the copy of RL One for trying things out, with made-up data. Connect
            Claude to production RL One instead: open this page there for the connector URL.
          </p>
        </Panel>
      )}
    </Page>
  );
}

function Steps({ children }: { readonly children: ReactNode }) {
  return <ol className="grid list-decimal gap-3 pl-5 text-sm">{children}</ol>;
}

function Step({ children }: { readonly children: ReactNode }) {
  return <li className="pl-1">{children}</li>;
}

function Code({ children }: { readonly children: ReactNode }) {
  return <code className="bg-muted rounded px-1 py-0.5 font-mono text-[0.85em]">{children}</code>;
}

function CopyField({
  label,
  value,
  mono = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success("Copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy", { description: "Select the text and copy it by hand." });
    }
  };
  return (
    <div className="mt-2 flex gap-2">
      <Input
        readOnly
        value={value}
        aria-label={label}
        className={mono ? "font-mono text-xs" : undefined}
        onFocus={(e) => e.currentTarget.select()}
      />
      <Button variant="outline" onClick={copy} aria-label={`Copy ${label.toLowerCase()}`}>
        {copied ? <CheckIcon /> : <CopyIcon />}
        Copy
      </Button>
    </div>
  );
}
