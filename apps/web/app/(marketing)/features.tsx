import Image, { type StaticImageData } from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { getAuthConfig } from "@/lib/auth-config";
import { cn } from "@/lib/utils";
import askDark from "./ask-dark.webp";
import askLight from "./ask-light.webp";
import auditDark from "./audit-dark.webp";
import auditLight from "./audit-light.webp";
import { FeatureIndex } from "./feature-index";
import gridDark from "./grid-dark.webp";
import gridLight from "./grid-light.webp";
import sharedDark from "./shared-dark.webp";
import sharedLight from "./shared-light.webp";
import { features } from "./site";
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

const WIDE = "(min-width: 105rem) 1344px, (min-width: 80rem) 74vw, 94vw";
const HALF = "(min-width: 105rem) 700px, (min-width: 64rem) 45vw, 94vw";

/** A picture of the dashboard in the visitor's theme. `bun run --cwd e2e shots` takes them again. */
function Shot({
  light,
  dark,
  alt,
  sizes = WIDE,
  className,
}: {
  light: StaticImageData;
  dark: StaticImageData;
  alt: string;
  sizes?: string;
  /** Its smallest size. Phones show a part of it, because the whole page would be too small to read. */
  className: string;
}) {
  const shared = cn("h-auto w-full", className);
  return (
    <ViewfinderFrame>
      <div className="overflow-hidden">
        <Image src={light} alt={alt} sizes={sizes} className={`${shared} dark:hidden`} />
        <Image src={dark} alt={alt} sizes={sizes} className={`${shared} hidden dark:block`} />
      </div>
    </ViewfinderFrame>
  );
}

/** Commands and what they print. Lines that start with # are comments. */
function Terminal({ children }: { children: string }) {
  return (
    <pre className="w-full overflow-x-auto bg-(--cobalt) px-5 py-5 type-mono-lg leading-6 text-white sm:px-8 sm:py-7">
      <code>
        {children.split("\n").map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: The lines never change.
          <span key={i} className={cn("block min-h-6", line.startsWith("#") && "text-white/75")}>
            {line}
          </span>
        ))}
      </code>
    </pre>
  );
}

type Fact = readonly [name: string, text: ReactNode];
type Entry = {
  id: string;
  /** Its name in the index. */
  label: string;
  title: string;
  intro: ReactNode;
  facts: readonly Fact[];
  /** The real thing: a picture of the dashboard, or what a command prints. */
  proof: ReactNode;
  /** The proof stands beside the text instead of under it. */
  beside?: boolean;
  link?: { href: string; text: string };
};

const Code = ({ children }: { children: ReactNode }) => (
  <code className="type-mono-lg text-foreground">{children}</code>
);

function Feature({ id, title, intro, facts, proof, beside, link }: Entry) {
  const head = (
    <div className="flex max-w-[42rem] flex-col gap-3">
      <h2 id={`${id}-title`} className="type-section text-balance">
        {title}
      </h2>
      <p className="type-read text-pretty text-foreground-2">{intro}</p>
    </div>
  );
  const list = (
    <dl className={cn("grid gap-x-10 gap-y-6", !beside && "md:grid-cols-3")}>
      {facts.map(([name, text]) => (
        <div key={name} className="flex flex-col gap-1">
          <dt className="type-read font-semibold">{name}</dt>
          <dd className="type-read text-pretty text-foreground-2">{text}</dd>
        </div>
      ))}
    </dl>
  );
  const more = link ? (
    <Link
      href={link.href}
      className="flex min-h-11 items-center self-start type-read font-medium text-accent-text underline underline-offset-4 hover:decoration-2"
    >
      {link.text}
    </Link>
  ) : null;

  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className={cn(
        "scroll-mt-14",
        beside
          ? "grid grid-cols-[minmax(0,1fr)] items-start gap-x-16 gap-y-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[auto_1fr]"
          : "flex flex-col gap-8",
      )}
    >
      {head}
      <div className={cn("min-w-0", beside && "lg:col-start-2 lg:row-span-2 lg:row-start-1")}>{proof}</div>
      {list}
      {more}
    </section>
  );
}

/** Everything between the hero and the footer, in the order someone meets it. */
export async function Features() {
  const [has, { vercel }] = await Promise.all([features(), getAuthConfig()]);
  const entries: Entry[] = [
    {
      id: "bring-in",
      label: "Bring in",
      title: "Bring in every project at once",
      intro: (
        <>
          Point <Code>hush scan</Code> at the folder with your code. It finds the .env files and shows how many keys
          each one holds, never a value.
        </>
      ),
      proof: <Terminal>{SCAN}</Terminal>,
      facts: [
        ["You choose", "Tick the projects you want. Nothing is sent before that, and your files stay where they are."],
        [
          "Only one project?",
          <>
            Run <Code>hush up</Code> in its folder. It saves the keys, reads them back and compares.
          </>,
        ],
        [
          "Same key twice",
          "It notices when projects share a value and offers to keep it once. Your computer compares them.",
        ],
      ],
      link: { href: "/agents", text: "Let your coding agent do it" },
    },
    {
      id: "compare",
      label: "Compare",
      title: "See which keys are missing where",
      intro: "Every project has its own dev, staging and prod, side by side. Add more if you need them.",
      proof: (
        <Shot
          light={gridLight}
          dark={gridDark}
          alt="A project called Shop in hush. Its keys are rows, with dev, staging and prod as columns. REDIS_URL is missing in staging and STRIPE_WEBHOOK_SECRET in prod."
          className="max-md:-ml-[14rem] max-md:w-[58rem] max-md:max-w-none"
        />
      ),
      facts: [
        ["Hidden until you ask", "Values stay covered. Open one and it covers itself again after 30 seconds."],
        ["Fill the gaps", "Paste a whole .env file, or add the missing keys one after the other."],
        ["Go back", "hush keeps the last 10 versions of each key, so a wrong paste is easy to undo."],
      ],
    },
    {
      id: "share",
      label: "Share",
      title: "Keep one copy of a key you use everywhere",
      intro: "Six projects with the same OpenAI key? Save it once as a shared key and link it where you need it.",
      beside: true,
      proof: (
        <Shot
          light={sharedLight}
          dark={sharedDark}
          sizes={HALF}
          alt="The shared key OPENAI_API_KEY in hush, with a hidden value for dev, staging and prod, when it was last read, and the projects that use it."
          className="min-w-[30rem]"
        />
      ),
      facts: [
        ["Change it once", "Every project that uses it has the new value the next time it starts."],
        ["Linked by you", "You pick the project and environment, and it can have another name there."],
        ["Who still uses it", "See each project and when it last read the key, so you know what to restart."],
      ],
    },
    {
      id: "ask",
      label: "Ask",
      title: "Get a key from someone without an account",
      intro:
        "Your client has the key. Name what you need, send them a link, and what they paste lands in your project.",
      beside: true,
      proof: (
        <Shot
          light={askLight}
          dark={askDark}
          sizes={HALF}
          alt="The page behind a link. It says sam@acme.dev asks for two keys for the project Mailer, warns to go on only if you expected this, and has a field for each key."
          className="min-w-[34rem]"
        />
      ),
      facts: [
        ["Works once", "The link ends when they send, or after 7 days. You can cancel it before that."],
        ["Only adds", "It can fill in the keys you named. It never shows or replaces a value."],
        ["Locked on the way", "Their browser encrypts what they paste. You get an email when it arrives."],
      ],
    },
    {
      id: "run",
      label: "Run",
      title: "Start your app with its keys",
      intro: (
        <>
          Put <Code>hush run</Code> in front of the command you already use. Your app reads them as environment
          variables, as before.
        </>
      ),
      proof: <Terminal>{RUN}</Terminal>,
      facts: [
        ["No .env file", "The values go to the process you start. No plain text is written to disk."],
        [
          "A token for each machine",
          "Limit it to one project, one environment and reading only. It can expire after an hour.",
        ],
        ["Works offline", "On a computer with a keychain, dev runs on an encrypted copy for up to 3 days."],
      ],
    },
    {
      id: "check",
      label: "Check",
      title: "Catch a missing key before you deploy",
      intro: (
        <>
          <Code>hush check</Code> reads your JavaScript and TypeScript, and compares the keys it uses with the ones hush
          has.
        </>
      ),
      beside: true,
      proof: <Terminal>{CHECK}</Terminal>,
      facts: [
        ["Stops the deploy", "Run it in CI. When a key is missing, the job fails."],
        ["Spots the wrong key", "It points out a test key or a localhost address in prod, and a live key in dev."],
      ],
    },
    ...(vercel
      ? [
          {
            id: "vercel",
            label: "Vercel",
            title: "Change it once, Vercel gets it too",
            intro: "Connect your team and link your projects. From then on hush sends every change for you.",
            proof: (
              <Shot
                light={vercelLight}
                dark={vercelDark}
                alt="The Vercel page in hush. Three projects send prod to production and staging to preview. One, shop, has newer values than its live site and offers a redeploy."
                className="max-md:w-[50rem] max-md:max-w-none"
              />
            ),
            facts: [
              ["Usually within a minute", "prod goes to production and staging to preview, or as you set it."],
              [
                "Redeploy when you say so",
                "If your live site still runs on old values, hush tells you and gives you the button.",
              ],
              ["Yours stay yours", "Variables you added in Vercel yourself are never changed or deleted."],
            ],
          } satisfies Entry,
        ]
      : []),
    {
      id: "protect",
      label: "Protect",
      title: "Know who opened what",
      intro:
        "Every secret opened, exported or changed is in the audit log, with who did it, when and from what address.",
      proof: (
        <Shot
          light={auditLight}
          dark={auditDark}
          alt="The audit log in hush. A laptop and GitHub Actions exported the keys of shop, and someone with a link sent keys to mailer."
          className="max-md:w-[52rem] max-md:max-w-none"
        />
      ),
      facts: [
        [
          "Emails you",
          "When a new browser signs in, a token turns up on a new network, or one reads many secrets within an hour.",
        ],
        has("passkeys")
          ? [
              "Asks who you are",
              "Sign in with a passkey or an authenticator app. hush asks again before it shows a value.",
            ]
          : ["Asks who you are", "Sign in with an authenticator app. hush asks again before it shows a value."],
        ["Each value on its own", "Every value has its own encryption key. The master key is not in the database."],
        ["What it is not", "hush isn't end-to-end encrypted. Our server unlocks a value to hand it to your app."],
        ["Your apps can only read", "Give them a token that can't change anything, and revoke it whenever you like."],
        [
          "Leave when you want",
          <>
            <Code>hush pull</Code> writes your keys back to a plain .env file.
          </>,
        ],
      ],
      link: { href: "/security", text: "How hush secures things" },
    },
  ];

  return (
    <div className="mx-auto grid w-full max-w-[1680px] grid-cols-[minmax(0,1fr)] gap-x-16 gap-y-16 px-5 py-24 sm:px-8 md:py-32 lg:px-12 xl:grid-cols-[9rem_minmax(0,1fr)]">
      <FeatureIndex items={entries.map(({ id, label }) => ({ id, label }))} />
      <div className="flex min-w-0 flex-col gap-24 md:gap-32">
        {entries.map((entry) => (
          <Feature key={entry.id} {...entry} />
        ))}
      </div>
    </div>
  );
}
