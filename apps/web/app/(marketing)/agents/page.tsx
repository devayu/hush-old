import { SITE_URL } from "@hush/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { CopyPrompt } from "@/components/q/copy-prompt";
import { ViewfinderFrame } from "@/components/q/viewfinder-frame";
import { prompt } from "@/lib/agent-prompt";
import { Article, Facts, Part } from "../article";

export const metadata: Metadata = {
  title: "Set up hush with a coding agent · hush",
  description: "One prompt that has your coding agent install hush, connect your project and start your app with it.",
};

const link = "text-accent-text underline underline-offset-4";

export default function AgentsPage() {
  return (
    <Article
      title="Let your agent set it up"
      intro="Paste one prompt into your coding agent. It installs hush, connects your project and starts your app with it. You add the secrets yourself, so they stay out of the chat."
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
              "Add your secrets",
              "Create a project in hush and add the values to its dev environment. Import .env adds a whole file at once.",
            ],
            [
              "Create a token",
              "Choose Read only and limit it to this project and dev. Then a mistake can't change a secret or reach production.",
            ],
            [
              "Sign in from your own terminal",
              <>
                Run <code className="type-mono-lg text-foreground">hush login</code> and paste the token there. It isn't
                shown as you paste.
              </>,
            ],
          ]}
        />
      </Part>

      <Part title="What your agent can still see">
        <p>
          The prompt tells your agent not to read values. It can't stop it. An agent that can start your app can also
          read what your app gets, so give it development values you could replace.
        </p>
        <p>
          The audit log shows each time the token fetched your secrets from hush, and you can revoke the token at any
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
