import type { Metadata } from "next";
import { PageWipe } from "@/components/q/page-wipe";
import { Astronaut } from "./astronaut";
import { Features } from "./features";
import { SiteHeader } from "./site-header";
import { Start } from "./start";

export const metadata: Metadata = {
  title: "hush · Secrets for your apps",
  description: "hush keeps your API keys and passwords encrypted, and hands them to your app when it runs.",
};

export default function LandingPage() {
  return (
    <>
      <PageWipe />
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

        <Features />
      </main>
    </>
  );
}
