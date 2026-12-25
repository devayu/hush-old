import { type ReactNode, ViewTransition } from "react";

/**
 * The title and actions share the first line. `status` has a line of its own with a fixed height, so pages that
 * share a header (a project's tabs) keep everything under it in the same place.
 */
export function PageHeader({
  title,
  meta,
  status,
  actions,
  projectSlug,
}: {
  /** Only the skeleton passes something else than text. */
  title: ReactNode;
  /** A control beside the title. */
  meta?: ReactNode;
  /** One quiet line under the title. */
  status?: ReactNode;
  /** The main action comes last, so what comes before it can differ between pages without moving it. */
  actions?: ReactNode;
  projectSlug?: string;
}) {
  return (
    <header className="mb-4 shrink-0">
      <div className="flex min-h-control items-start justify-between gap-4 max-sm:min-h-11">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-1">
          <h1
            className="max-w-full min-w-0 truncate type-page max-sm:leading-11"
            title={typeof title === "string" ? title : undefined}
          >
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
      </div>
      {status ? <div className="flex min-h-8 min-w-0 items-center">{status}</div> : null}
    </header>
  );
}
