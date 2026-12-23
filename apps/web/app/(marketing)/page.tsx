import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { Astronaut } from "./astronaut";
import gridDark from "./grid-dark.webp";
import gridLight from "./grid-light.webp";
import { SiteHeader } from "./site-header";
import { Start } from "./start";

export const metadata: Metadata = {
  title: "hush · Secrets for your apps",
  description: "hush keeps your API keys and passwords encrypted, and hands them to your app when it runs.",
};

/** On phones the picture keeps a readable size and shows the grid, not the sidebar. */
const shot = "h-auto w-full max-md:-ml-[13.5rem] max-md:w-[58rem] max-md:max-w-none";
const alt =
  "The hush dashboard comparing the keys of a project called shop across dev, staging and prod, with two missing values marked.";

export default function LandingPage() {
  return (
    <main>
      <section className="on-cobalt relative isolate flex min-h-svh flex-col overflow-hidden">
        <Astronaut className="top-12 left-1/2 aspect-[3/4] h-[min(53svh,124vw)] w-auto -translate-x-1/2 wide:top-auto wide:bottom-0 wide:h-[min(100svh-16px,56vw)]" />
        <SiteHeader />
        <div
          id="content"
          tabIndex={-1}
          className="relative flex grow outline-none flex-col justify-end gap-6 px-5 pt-[min(52svh,120vw)] pb-10 sm:px-8 lg:px-12 wide:flex-row wide:items-center wide:justify-between wide:pt-16 wide:pb-16"
        >
          <h1 data-calm className="q-enter type-pixel-hero whitespace-nowrap">
            Your .env,
            <br />
            kept quiet.
          </h1>
          <div
            data-calm
            className="q-enter flex max-w-[30rem] flex-col gap-6 [animation-delay:100ms] wide:w-[min(21rem,24vw)]"
          >
            <p className="type-lead text-pretty">
              hush keeps your API keys and passwords encrypted, and hands them to your app when it runs.
            </p>
            <Start />
          </div>
        </div>
      </section>

      <section className="mx-auto w-full max-w-[1680px] px-5 pt-24 sm:px-8 md:pt-32 lg:px-12">
        <div className="mb-10 flex max-w-[38rem] flex-col gap-3">
          <h2 className="type-section text-balance">See the missing key before you deploy</h2>
          <p className="type-read text-pretty text-foreground-2">
            Every project, every environment, side by side. Values stay hidden until you open one.
          </p>
        </div>
        <ViewfinderFrame>
          <div className="overflow-hidden">
            <Image
              src={gridLight}
              alt={alt}
              sizes="(min-width: 105rem) 1584px, 94vw"
              className={`${shot} dark:hidden`}
            />
            <Image
              src={gridDark}
              alt={alt}
              sizes="(min-width: 105rem) 1584px, 94vw"
              className={`${shot} hidden dark:block`}
            />
          </div>
        </ViewfinderFrame>
      </section>

      <section className="mx-auto grid w-full max-w-[1680px] gap-x-16 gap-y-20 px-5 py-24 sm:px-8 md:grid-cols-2 md:py-32 lg:px-12">
        <div className="flex min-w-0 flex-col items-start gap-3">
          <h2 className="type-section text-balance">Run your app with them</h2>
          <p className="type-read text-pretty text-foreground-2">
            Put <code className="type-mono-lg">hush run</code> in front of the command you already use. Your app gets
            the values as environment variables. No .env file is written.
          </p>
          <pre className="mt-3 w-full overflow-x-auto bg-(--cobalt) px-5 py-4 type-mono-lg text-white">
            <code>hush run -p shop -e dev -- npm run dev</code>
          </pre>
          <Link
            href="/agents"
            className="flex min-h-11 items-center type-read font-medium text-accent-text underline underline-offset-4 hover:decoration-2"
          >
            Let your coding agent set it up
          </Link>
        </div>
        <div className="flex min-w-0 flex-col items-start gap-3">
          <h2 className="type-section text-balance">Know when something reads them</h2>
          <p className="type-read text-pretty text-foreground-2">
            The audit log records who opened which secret, when, and from what address. You get an email when a token
            turns up on a new network or a new browser signs in.
          </p>
          <Link
            href="/security"
            className="flex min-h-11 items-center type-read font-medium text-accent-text underline underline-offset-4 hover:decoration-2"
          >
            How hush secures things
          </Link>
        </div>
      </section>
    </main>
  );
}
