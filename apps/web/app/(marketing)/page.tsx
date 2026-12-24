import type { Metadata } from "next";
import Image, { type StaticImageData } from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { getAuthConfig } from "@/lib/auth-config";
import { Astronaut } from "./astronaut";
import gridDark from "./grid-dark.webp";
import gridLight from "./grid-light.webp";
import { features } from "./site";
import { SiteHeader } from "./site-header";
import { Start } from "./start";
import vercelDark from "./vercel-dark.webp";
import vercelLight from "./vercel-light.webp";

export const metadata: Metadata = {
  title: "hush · Secrets for your apps",
  description: "hush keeps your API keys and passwords encrypted, and hands them to your app when it runs.",
};

/** A picture of the dashboard in the visitor's theme. `bun run --cwd e2e shots` takes them again. */
function Shot({
  light,
  dark,
  alt,
  sizes,
  className,
}: {
  light: StaticImageData;
  dark: StaticImageData;
  alt: string;
  sizes: string;
  /** How it is cropped on phones, where the whole page would be too small to read. */
  className: string;
}) {
  const shared = `h-auto w-full max-md:max-w-none ${className}`;
  return (
    <ViewfinderFrame>
      <div className="overflow-hidden">
        <Image src={light} alt={alt} sizes={sizes} className={`${shared} dark:hidden`} />
        <Image src={dark} alt={alt} sizes={sizes} className={`${shared} hidden dark:block`} />
      </div>
    </ViewfinderFrame>
  );
}

function Feature({
  title,
  href,
  link,
  command,
  children,
}: {
  title: string;
  href: string;
  link: string;
  command?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-3">
      <h2 className="type-section text-balance">{title}</h2>
      <p className="type-read text-pretty text-foreground-2">{children}</p>
      {command ? (
        <pre className="mt-3 w-full overflow-x-auto bg-(--cobalt) px-5 py-4 type-mono-lg text-white">
          <code>{command}</code>
        </pre>
      ) : null}
      <Link
        href={href}
        className="flex min-h-11 items-center type-read font-medium text-accent-text underline underline-offset-4 hover:decoration-2"
      >
        {link}
      </Link>
    </div>
  );
}

export default async function LandingPage() {
  const [has, { vercel }] = await Promise.all([features(), getAuthConfig()]);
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
        <Shot
          light={gridLight}
          dark={gridDark}
          alt="The hush dashboard comparing the keys of a project called shop across dev, staging and prod, with two missing values marked."
          sizes="(min-width: 105rem) 1584px, 94vw"
          className="max-md:-ml-[13.5rem] max-md:w-[58rem]"
        />
      </section>

      {vercel ? (
        <section className="mx-auto grid w-full max-w-[1680px] grid-cols-[minmax(0,1fr)] items-center gap-x-16 gap-y-10 px-5 pt-24 sm:px-8 md:pt-32 lg:grid-cols-[20rem_minmax(0,1fr)] lg:px-12">
          <div className="flex max-w-[38rem] flex-col gap-3">
            <h2 className="type-section text-balance">Change it once, Vercel gets it too</h2>
            <p className="type-read text-pretty text-foreground-2">
              Connect your Vercel team and link your projects. When you change a secret in hush, it sends the new value
              to Vercel.
            </p>
            <p className="type-read text-pretty text-foreground-2">
              If your live site still runs on old values, hush says so and gives you a Redeploy button.
            </p>
          </div>
          <Shot
            light={vercelLight}
            dark={vercelDark}
            alt="The Vercel page in hush. Three projects send prod to production and staging to preview. One, shop, has newer values than its live site and offers a redeploy."
            sizes="(min-width: 105rem) 1200px, (min-width: 64rem) 65vw, 94vw"
            className="max-md:w-[50rem]"
          />
        </section>
      ) : null}

      <section className="mx-auto grid w-full max-w-[1680px] gap-x-16 gap-y-20 px-5 py-24 sm:px-8 md:grid-cols-2 md:py-32 lg:px-12">
        <Feature
          title="Run your app with them"
          command="hush run -p shop -e dev -- npm run dev"
          href="/agents"
          link="Let your coding agent set it up"
        >
          Put <code className="type-mono-lg">hush run</code> in front of the command you already use. Your app gets the
          values as environment variables. No .env file is written.
        </Feature>
        <Feature
          title="Give each machine only what it needs"
          command="hush login"
          href="/security"
          link="More about tokens"
        >
          Computers and CI sign in with a token. Limit it to one project, one environment and reading only, and let it
          expire after an hour or after months. You can revoke it at any time.
        </Feature>
        {has("passkeys") ? (
          <Feature
            title="Sign in with a passkey or an authenticator"
            href="/security"
            link="How signing in is protected"
          >
            Use your fingerprint, face or a security key. If you keep a password, add codes from an authenticator app.
            hush also asks who you are before it shows you a secret.
          </Feature>
        ) : null}
        <Feature title="Know when something reads them" href="/security" link="How hush secures things">
          The audit log records who opened which secret, when, and from what address. You get an email when a token
          turns up on a new network or a new browser signs in.
        </Feature>
      </section>
    </main>
  );
}
