import { SITE_URL } from "@hush/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { CopyPrompt } from "@/components/q/copy-prompt";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { prompt } from "@/lib/agent-prompt";
import { Article, Facts, Part } from "../article";

export const metadata: Metadata = {
  title: "Set up hush with a coding agent · hush",
  description:
    "One prompt that has your coding agent install hush, bring in your .env files and start your app with them.",
};

const link = "text-accent-text underline underline-offset-4";

export default function AgentsPage() {
  return (
    <Article
      title="Let your agent set it up"
      intro="Paste one prompt into your coding agent. It installs hush, brings in your .env files and starts your app. You approve the sign-in, and no value reaches the chat."
      action={<CopyPrompt text={prompt} variant="inverse" size="hero" />}
    >
      <Part
        title="The prompt"
        note="For Claude Code, Codex, Cursor or any agent that can run commands in your project."
      >
        <ViewfinderFrame>
          <pre className="px-5 py-5 type-mono whitespace-pre-wrap text-foreground [text-wrap-style:auto] [overflow-wrap:anywhere] sm:px-6">
            <code>{prompt.trimEnd()}</code>
          </pre>
        </ViewfinderFrame>
        <div className="flex flex-col items-start gap-4 pt-3">
          <CopyPrompt text={prompt} size="form" />
          <p>
            The same text is at{" "}
            <a href="/agents.md" className={link}>
              {SITE_URL.replace("https://", "")}/agents.md
            </a>
            , if you would rather give your agent a link.
          </p>
        </div>
      </Part>

      <Part title="What you do" note="Your agent stops and waits for these.">
        <Facts
          items={[
            [
              "Approve the sign-in",
              "Your browser opens a page with a code. Approve it when your agent tells you the same code. The sign-in goes straight to your computer, never into the chat.",
            ],
            [
              "Say yes to the list",
              "Your agent shows which .env files it found and how many keys they hold. Nothing is saved in hush before you agree, and your files stay where they are.",
            ],
            [
              "Add what is missing",
              "It names the keys your code reads that hush doesn't have. You add those in the dashboard.",
            ],
          ]}
        />
      </Part>

      <Part title="What your agent can still see">
        <p>
          The prompt tells your agent not to read values. It can't stop it. An agent that can start your app can also
          read what your app gets, so give it development values you could replace. If it should only read from now on,
          run <code className="type-mono-lg text-foreground">hush login</code> again when it is done and choose Read
          only.
        </p>
        <p>
          The audit log shows each time your computer fetched secrets from hush, and you can revoke its sign-in at any
          time. More on that in{" "}
          <Link href="/security" className={link}>
            how hush secures things
          </Link>
          .
        </p>
      </Part>
    </Article>
  );
}
