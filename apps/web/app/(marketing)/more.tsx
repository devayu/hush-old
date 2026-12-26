import { ArrowRightIcon } from "lucide-react";
import Link from "next/link";
import { INSET, Section, Title } from "./panel";

const PAGES = [
  { href: "/agents", name: "Agents", line: "Let your coding agent set hush up." },
  { href: "/security", name: "Security", line: "How your keys are kept, and who can read them." },
  { href: "/privacy", name: "Privacy", line: "What hush stores about you." },
];

/** The pages with the details, in plain text. */
export function More() {
  return (
    <Section id="more" className="pb-32 md:pb-48">
      <div className={INSET}>
        <Title id="more">Read the details</Title>
      </div>
      <ul className="mt-10 grid divide-y divide-border [--i:1] max-md:mx-5 max-md:sm:mx-8 md:mt-16 md:grid-cols-3 md:divide-x md:divide-y-0">
        {PAGES.map(({ href, name, line }) => (
          <li key={href} className="reveal py-6 md:px-8 md:py-0 md:first:pl-0 md:last:pr-0">
            <Link href={href} className="group flex h-full flex-col gap-1">
              <span className="type-title">{name}</span>
              <span className="max-w-[30ch] type-read text-balance text-foreground-3">{line}</span>
              <span className="mt-auto flex min-h-11 items-center gap-2 pt-3 type-body-strong underline-offset-4 group-hover:underline">
                Read more
                <ArrowRightIcon aria-hidden="true" className="size-4" />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}
