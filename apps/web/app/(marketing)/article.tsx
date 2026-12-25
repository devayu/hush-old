import type { ReactNode } from "react";
import { PageWipe } from "@/components/q/page-wipe";
import { PixelField } from "@/components/q/pixel-field";
import { contact, updated } from "./site";
import { SiteHeader } from "./site-header";

/** A page people read: cobalt opener, one column at a comfortable measure. */
export function Article({
  title,
  intro,
  action,
  children,
}: {
  title: string;
  intro: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <PageWipe />
      <main>
        <div className="on-cobalt relative isolate">
          <div className="absolute inset-0 -z-10 overflow-hidden">
            <PixelField />
          </div>
          <div className="mx-auto w-full max-w-[1680px]">
            <SiteHeader />
          </div>
          <div
            id="content"
            tabIndex={-1}
            className="outline-none mx-auto w-full max-w-[1680px] px-5 pt-20 pb-16 sm:px-8 md:pt-28 lg:px-12"
          >
            <h1 className="q-enter max-w-[20ch] type-pixel-hero text-balance">{title}</h1>
            <p className="q-enter mt-6 max-w-[38rem] [animation-delay:60ms] type-lead text-pretty">{intro}</p>
            {action ? <div className="q-enter mt-8 [animation-delay:120ms]">{action}</div> : null}
          </div>
        </div>
        <div className="q-enter mx-auto flex w-full max-w-[1680px] flex-col gap-16 [animation-delay:160ms] px-5 pt-16 pb-24 sm:px-8 md:pt-20 lg:px-12">
          {children}
          <p className="type-body text-foreground-3">Last updated {updated}.</p>
        </div>
      </main>
    </>
  );
}

/** Heading on the left, text on the right. Stacks on small screens. */
export function Part({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="grid gap-x-16 gap-y-5 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <div className="flex flex-col gap-2">
        <h2 className="type-section text-balance">{title}</h2>
        {note ? <p className="type-read text-pretty text-foreground-2">{note}</p> : null}
      </div>
      <div className="flex min-w-0 max-w-[44rem] flex-col gap-4 type-read text-pretty text-foreground-2 lg:pt-1">
        {children}
      </div>
    </section>
  );
}

export function Facts({ items }: { items: readonly (readonly [string, ReactNode])[] }) {
  return (
    <dl className="flex flex-col gap-7">
      {items.map(([name, text]) => (
        <div key={name} className="flex flex-col gap-1">
          <dt className="font-semibold text-foreground">{name}</dt>
          <dd className="text-pretty">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Contact() {
  return (
    <a href={`mailto:${contact}`} className="text-accent-text underline underline-offset-4">
      {contact}
    </a>
  );
}
