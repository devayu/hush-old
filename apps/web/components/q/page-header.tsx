import { type ReactNode, ViewTransition } from "react";

export function PageHeader({
  title,
  meta,
  actions,
  projectSlug,
}: {
  title: string;
  /** Short status beside the title. Wraps below it on narrow screens. */
  meta?: ReactNode;
  actions?: ReactNode;
  projectSlug?: string;
}) {
  return (
    <header className="mb-4 flex shrink-0 items-start justify-between gap-4">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-1">
        <h1 className="max-w-full min-w-0 truncate type-page max-sm:leading-11" title={title}>
          {projectSlug ? (
            <ViewTransition name={`project-${projectSlug}`} default="none" share="hush-move">
              <span className="block w-fit max-w-full truncate">{title}</span>
            </ViewTransition>
          ) : (
            title
          )}
        </h1>
        {meta}
      </div>
      {actions ? (
        <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-4 sm:[&_.draft-btn]:h-control">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
