import type { Metadata } from "next";
import Link from "next/link";
import { Article, Contact, Part } from "../article";
import { operator } from "../site";

export const metadata: Metadata = {
  title: "Terms · hush",
  description: "The agreement between you and the people who run hush.",
};

export default function TermsPage() {
  return (
    <Article
      title="Terms"
      intro={`These are the terms between you and ${operator}, who run hush. By using hush you agree to them. If you use it for a company, you agree on its behalf.`}
    >
      <Part title="Your account">
        <p>
          Keep your password, authenticator and tokens to yourself. What happens under your account is your
          responsibility, so revoke a token as soon as you think someone else has it, and tell us if your account was
          used without you.
        </p>
      </Part>
      <Part title="Your secrets">
        <p>
          What you store stays yours. You let us store it, back it up, and unlock it when you or your tokens ask. We
          don't use it for anything else. Only store keys and passwords that you are allowed to have.
        </p>
      </Part>
      <Part title="What you can't do">
        <p>
          Don't use hush to break the law, hold stolen credentials, attack other systems, or get around its limits.
          Don't try to read another account's data. Testing the security of your own account is fine. The{" "}
          <Link href="/security" className="text-accent-text underline underline-offset-4">
            security page
          </Link>{" "}
          says how to report what you find.
        </p>
      </Part>
      <Part title="Early software">
        <p>
          hush is new and has no uptime promise. Keep a copy of anything you can't afford to lose, and be ready to
          replace a key at its source if you need to. We may change or remove features. If we shut hush down, we will
          email you first and leave time to export.
        </p>
      </Part>
      <Part title="Price">
        <p>hush is free today. If that changes, we will tell you before we charge you anything.</p>
      </Part>
      <Part title="Ending it">
        <p>
          You can stop using hush at any time. We may suspend an account that breaks these terms or puts others at risk,
          and will tell you why unless the law stops us.
        </p>
      </Part>
      <Part title="What we are liable for">
        <p>
          hush is provided as it is, without warranties. As far as the law allows, we are not liable for lost profits,
          lost data or indirect damage from using it. Nothing here limits rights that the law doesn't let you give up.
        </p>
      </Part>
      <Part title="Law and courts">
        <p>
          Indian law applies to these terms. Disputes go to the courts in Delhi, unless the law where you live gives you
          the right to use your own courts.
        </p>
      </Part>
      <Part title="Changes and questions">
        <p>
          If we change these terms in a way that matters, we will email you before the change takes effect. For
          questions, write to <Contact />.
        </p>
      </Part>
    </Article>
  );
}
