import type { HistoryArea } from "@rl-one/domain";
import type { ReactNode } from "react";
import { Page as AppPage, PageHeader, Panel } from "@/components/app/page";
import { AreaHistoryButton } from "@/components/history/history-sheet";
import { cn } from "@/lib/utils";

/**
 * The body of a staff page: a title row and the page's sections. Kept for the older
 * screens; it renders the current `Page` and `PageHeader` from `components/app/page.tsx`,
 * which new screens should use directly.
 */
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
  /** Whose changes its History button lists, for a Setup screen; needs `title` to be text. */
  history?: HistoryArea;
  /** A row of tabs above the title, for a screen that is one tab of a page ("To order"). */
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

/** A titled panel around one part of a page: the current `Panel` with a wrapping action row. */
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
