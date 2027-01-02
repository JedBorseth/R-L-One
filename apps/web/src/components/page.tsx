import type { HistoryArea } from "@rl-one/domain";
import type { ReactNode } from "react";
import { Page as AppPage, PageHeader, Panel } from "@/components/app/page";
import { AreaHistoryButton } from "@/components/history/history-sheet";
import { cn } from "@/lib/utils";

/** The older screens' page; new ones use `components/app/page.tsx` directly. */
export function Page({
  title,
  description,
  actions,
  history,
  tabs,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Whose changes its History button lists; `title` must be text. */
  history?: HistoryArea;
  /** Tabs above the title, for a screen that is one tab of a page. */
  tabs?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AppPage>
      {tabs}
      <PageHeader
        title={title}
        description={description}
        actions={
          history === undefined ? (
            actions
          ) : (
            <>
              <AreaHistoryButton area={history} title={String(title)} />
              {actions}
            </>
          )
        }
      />
      {children}
    </AppPage>
  );
}

export function Section({
  title,
  description,
  actions,
  className,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Panel
      title={title}
      description={description}
      action={actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      className={cn(className)}
    >
      {children}
    </Panel>
  );
}
