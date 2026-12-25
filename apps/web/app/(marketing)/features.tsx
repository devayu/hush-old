import Image, { type StaticImageData } from "next/image";
import Link from "next/link";
import type * as React from "react";
import { Code } from "@/components/q/code";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { getAuthConfig } from "@/lib/auth-config";
import { cn } from "@/lib/utils";
import askDark from "./ask-dark.webp";
import askLight from "./ask-light.webp";
import auditDark from "./audit-dark.webp";
import auditLight from "./audit-light.webp";
import { type Feature, FeatureList } from "./feature-list";
import gridDark from "./grid-dark.webp";
import gridLight from "./grid-light.webp";
import { Reveal } from "./reveal";
import sharedDark from "./shared-dark.webp";
import sharedLight from "./shared-light.webp";
import vercelDark from "./vercel-dark.webp";
import vercelLight from "./vercel-light.webp";

/** What `hush scan ~/code --dry-run` prints for three small projects. */
const SCAN = `$ hush scan ~/code --dry-run
3 projects, 4 env files, 12 keys
  blog         dev 3
  client-site  dev 2
  shop         dev 4  prod 3
Same value in several projects, so it could be one shared key:
  OPENAI_API_KEY  3 projects: blog, client-site, shop
  RESEND_API_KEY  2 projects: blog, shop`;

/** What `hush check` prints for an app with one of each. */
const CHECK = `$ hush check -e prod
Missing   STRIPE_WEBHOOK_SECRET  used in src/webhook.ts:1
Unused    OLD_KEY                no file names it
Suspect   STRIPE_SECRET_KEY      test key in prod
1 missing from shop/prod`;

const RUN = `# On your computer. Sign in once, in your browser.
hush login
hush run -- npm run dev

# In CI, with HUSH_TOKEN set to a token that only reads prod.
hush run -p shop -e prod -- node server.js

# Docker gets them the same way.
hush run -- docker compose up`;

/** A picture of the dashboard in the visitor's theme. `bun run --cwd e2e shots` takes them again. */
function Shot({
  light,
  dark,
  alt,
  phone,
}: {
  light: StaticImageData;
  dark: StaticImageData;
  alt: string;
  /** Phones show it larger, and only a part: how much of its left side is left out. */
  phone?: string;
}) {
  const shared = cn("size-full max-w-none object-cover object-left-top max-sm:size-[150%]", phone);
  const sizes = "(min-width: 64rem) 60vw, 700px";
  return (
    <ViewfinderFrame className="h-full">
      <div className="h-full overflow-hidden">
        <Image src={light} alt={alt} sizes={sizes} className={cn(shared, "dark:hidden")} />
        <Image src={dark} alt={alt} sizes={sizes} className={cn(shared, "hidden dark:block")} />
      </div>
    </ViewfinderFrame>
  );
}

/** Commands and what they print. Lines that start with # are comments. */
function Terminal({ children }: { children: string }) {
  const lines = children.split("\n");
  const typed = lines[0]?.startsWith("$ ") ? lines[0].length - 2 : 0;
  return (
    <pre
      style={{ "--typed": typed } as React.CSSProperties}
      className="h-full overflow-x-auto bg-(--cobalt) px-5 py-6 type-mono-lg leading-7 text-white sm:p-8 lg:p-6 xl:p-12 xl:text-[16px] xl:leading-8"
    >
      <code>
        {lines.map((line, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: The lines never change.
            key={i}
            style={{ "--i": i } as React.CSSProperties}
            className={cn("terminal-line block min-h-7 xl:min-h-8", line.startsWith("#") && "text-white/75")}
          >
            {typed && i === 0 ? (
              <>
                {"$ "}
                <span className="terminal-typed">
                  <span>{line.slice(2)}</span>
                </span>
              </>
            ) : (
              line
            )}
          </span>
        ))}
      </code>
    </pre>
  );
}

const MORE = "flex min-h-11 items-center type-read text-accent-text underline underline-offset-4 hover:decoration-2";

/** Everything between the hero and the footer, in the order someone meets it. */
export async function Features() {
  const { vercel } = await getAuthConfig();
  const items: Feature[] = [
    {
      id: "scan",
      title: "Bring in every project at once",
      line: (
        <>
          <Code>hush scan</Code> finds your .env files. You pick what to import.
        </>
      ),
      proof: <Terminal>{SCAN}</Terminal>,
    },
    {
      id: "compare",
      title: "See which keys are missing where",
      line: "dev, staging and prod, side by side.",
      proof: (
        <Shot
          light={gridLight}
          dark={gridDark}
          alt="A project called Shop in hush. Its keys are rows, with dev, staging and prod as columns. REDIS_URL is missing in staging and STRIPE_WEBHOOK_SECRET in prod."
          phone="max-sm:-ml-[32%]"
        />
      ),
    },
    {
      id: "share",
      title: "Use one key in many projects",
      line: "Change it once and they all have the new one.",
      proof: (
        <Shot
          light={sharedLight}
          dark={sharedDark}
          alt="The shared key OPENAI_API_KEY in hush, with a hidden value for dev, staging and prod, when it was last read, and the projects that use it."
          phone="max-sm:-ml-[50%]"
        />
      ),
    },
    {
      id: "ask",
      title: "Get a key from someone else",
      line: "Send a link. They need no account, and it only works once.",
      proof: (
        <Shot
          light={askLight}
          dark={askDark}
          alt="The page behind a link. It says sam@acme.dev asks for two keys for the project Mailer, warns to go on only if you expected this, and has a field for each key."
          phone="max-sm:-ml-[12%]"
        />
      ),
    },
    {
      id: "run",
      title: "Start your app with its keys",
      line: (
        <>
          Put <Code>hush run</Code> in front of your command. No .env file needed.
        </>
      ),
      proof: <Terminal>{RUN}</Terminal>,
    },
    {
      id: "check",
      title: "Catch a missing key before you deploy",
      line: (
        <>
          <Code>hush check</Code> compares your code with what hush holds.
        </>
      ),
      proof: <Terminal>{CHECK}</Terminal>,
    },
    ...(vercel
      ? [
          {
            id: "vercel",
            title: "Keep Vercel up to date",
            line: "Changes go there by themselves. You decide when to redeploy.",
            proof: (
              <Shot
                light={vercelLight}
                dark={vercelDark}
                alt="The Vercel page in hush. Three projects send prod to production and staging to preview. One, shop, has newer values than its live site and offers a redeploy."
              />
            ),
          },
        ]
      : []),
    {
      id: "audit",
      title: "Know who opened what",
      line: "Every read is logged. Odd ones reach you by email.",
      proof: (
        <Shot
          light={auditLight}
          dark={auditDark}
          alt="The audit log in hush. A laptop and GitHub Actions exported the keys of shop, and someone with a link sent keys to mailer."
        />
      ),
    },
  ];

  return (
    <Reveal
      aria-labelledby="features"
      className="mx-auto flex w-full max-w-[1680px] flex-col gap-8 px-5 py-16 sm:px-8 md:py-20 lg:px-12"
    >
      <h2 id="features" className="reveal type-section">
        What hush does
      </h2>
      <FeatureList items={items} />
      <div className="reveal flex flex-wrap gap-x-8 [--i:7]">
        <Link href="/agents" className={MORE}>
          Set it up with a coding agent
        </Link>
        <Link href="/security" className={MORE}>
          How hush secures things
        </Link>
      </div>
    </Reveal>
  );
}
