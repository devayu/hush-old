import Link from "next/link";
import { ThemeTogglePill } from "@/components/q/theme-toggle-pill";
import { operator, operatorUrl, sourceUrl } from "./site";
import { Space } from "./space";
import { Start } from "./start";

const links = [
  { href: "/agents", label: "Set up with an agent" },
  { href: "/security", label: "How hush secures things" },
  ...(sourceUrl ? [{ href: sourceUrl, label: "Code on GitHub" }] : []),
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/login", label: "Sign in" },
];

export function SiteFooter() {
  return (
    <footer className="space on-cobalt relative isolate flex min-h-[max(50rem,112svh)] max-md:min-h-[58rem] flex-col overflow-hidden">
      <Space />
      <div className="relative mx-auto grid w-full max-w-[1680px] gap-12 px-5 pt-40 sm:px-8 md:grid-cols-[1fr_auto] lg:px-12">
        <div data-calm className="flex w-fit flex-col gap-8">
          <h2 className="max-w-[17ch] type-pixel-hero text-balance">In space, no one can hear your API keys.</h2>
          <Start />
        </div>
        <nav data-calm aria-label="Footer" className="w-fit">
          <ul className="flex flex-col">
            {links.map(({ href, label }) => (
              <li key={href}>
                <Link
                  href={href}
                  className="flex min-h-11 items-center type-read text-white underline-offset-4 hover:underline"
                >
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <div className="relative mx-auto mt-auto flex w-full max-w-[1680px] items-center justify-between px-5 pb-5 sm:px-8 lg:px-12">
        <p className="type-body text-white/90">
          © 2026{" "}
          <a href={operatorUrl} className="inline-flex min-h-11 items-center underline underline-offset-4">
            {operator}
          </a>
        </p>
        <ThemeTogglePill />
      </div>
    </footer>
  );
}
