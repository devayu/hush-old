import { type ReactNode, ViewTransition } from "react";

export function PageHeader({
  title,
  actions,
  projectSlug,
}: {
  title: string;
  actions?: ReactNode;
  projectSlug?: string;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-center justify-between gap-4 sm:mb-7">
      <h1
        className="min-w-28 flex-1 truncate text-[24px] leading-tight font-semibold tracking-[-0.035em] sm:text-[30px]"
        title={title}
      >
        {projectSlug ? (
          <ViewTransition name={`project-${projectSlug}`} default="none" share="hush-move">
            <span className="block w-fit max-w-full truncate">{title}</span>
          </ViewTransition>
        ) : (
          title
        )}
      </h1>
      {actions ? (
        <div className="flex max-w-full flex-wrap items-center gap-4 sm:[&_.draft-btn]:h-10 sm:[&_.draft-btn]:px-4">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
