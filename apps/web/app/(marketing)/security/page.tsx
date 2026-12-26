import type { Metadata } from "next";
import Link from "next/link";
import { getAuthConfig } from "@/lib/auth-config";
import { Article, Contact, Facts, Part } from "../article";
import { features, sourceUrl } from "../site";
import { KeyChain } from "./key-chain";

export const metadata: Metadata = {
  title: "How hush secures things · hush",
  description: "What hush does with your secrets, and what it can't protect you from.",
};

export default async function SecurityPage() {
  const [has, { vercel }] = await Promise.all([features(), getAuthConfig()]);
  return (
    <Article
      title="How hush secures things"
      intro="We won't tell you hush can't be hacked. The aim is to make every way in slow, noisy and poor value, so that giving up is the sensible choice. This page says how, and where the limits are."
    >
      <Part title="What happens to a secret" note="Each value has its own key, and that key is locked too.">
        <p>
          When you save a value, hush makes a new random key and encrypts the value with it (XChaCha20-Poly1305). It
          locks that key with the key of the environment, and that one with a master key. The database only ever gets
          the locked parts.
        </p>
        <p>
          Each value is also tied to its project, environment, name and version. Copy a locked row somewhere else in the
          database and it will not open.
        </p>
        <div className="pt-4">
          <KeyChain kms={has("kms")} />
        </div>
      </Part>

      <Part title="What stands in the way">
        <Facts
          items={[
            [
              "A copy of the database is not enough",
              "The master key is kept outside the database. Someone with only the database sees names and dates, but no values.",
            ],
            ...(has("kms")
              ? [
                  [
                    "The master key never leaves Google Cloud KMS",
                    "KMS is a service that holds a key and never hands it out. The hush server sends Google one locked environment key and gets that one key back. An attacker on the server could ask while they are there, but could not take the master key away. Access can be switched off in one place.",
                  ] as const,
                ]
              : []),
            ...(has("passkeys")
              ? [
                  [
                    "Passkeys",
                    "Sign in with your fingerprint, face or a security key. A passkey only works on the real hush address, so a fake sign-in page gets nothing it can use.",
                  ] as const,
                ]
              : []),
            [
              "Signing in",
              "Passwords are at least 12 characters and stored as scrypt hashes. You can add an authenticator app, with backup codes for a lost phone. Too many wrong passwords for one account stop further tries from every browser it hasn't used before. hush asks who you are again before it changes how you sign in or creates a token.",
            ],
            [
              "Tokens for your machines",
              "A computer signs in through your browser. Its token is encrypted on the way to that computer, so you never copy it, and lasts 90 days. For a server or CI you make a token yourself. Limit it to one project, one environment and reading only, and let it expire after an hour for a quick job. We store only a hash of a token, and you can revoke it at any time.",
            ],
            [
              "Links that ask for a key",
              "You can ask someone without an account for a key. The link works once, within 7 days, and only adds the keys you named. It never shows what you have. What they paste is encrypted in their browser. They see the email address of the account that asks, and can report the link.",
            ],
            [
              "Opening a secret",
              "The dashboard asks who you are before it shows a value, and again after 30 minutes. A stolen session can't open anything on its own. The value is then encrypted for that one browser tab. Values you save are encrypted in the tab too, so the servers and logs on the way never see them.",
            ],
            [
              "How values travel",
              "On top of HTTPS, each value you open or save in the dashboard is locked with AES-256-GCM. The key for it is agreed between your tab and the hush server (ECDH P-256, HKDF-SHA256) and never sent. Your tab makes a new key pair each time, and the server's key for saving changes every hour. An opened value is tied to its project, environment and name, and padded to hide its exact length.",
            ],
            [
              "Emails when something looks off",
              "You hear about a sign-in from a new browser, a new token, a token used from a new network, and a token that reads many secrets within an hour.",
            ],
            [
              "A log nobody edits",
              "Every opened secret, export, change and sign-in is recorded with the time and address. The database refuses to change or delete those records when the app asks.",
            ],
            [
              "On your screen and your computer",
              "Hidden values all have the same width, so their length gives nothing away. An opened value hides after 30 seconds. The hush command passes values to your app in memory, and its offline copy is encrypted with a key from your system keychain.",
            ],
            [
              "Backups",
              "hush saves an encrypted copy every hour and keeps the last one of each day for 14 days. Before it stores a copy, it checks the copy and opens the secrets of up to 20 environments picked at random.",
            ],
            ...(has("recoveryCopy")
              ? [
                  [
                    "A recovery key that is offline",
                    "Losing the key service would otherwise lose everything. Every environment key is also locked with a second key that is kept off every server. The server can lock with it but not open.",
                  ] as const,
                ]
              : []),
            ...(has("accountLimits")
              ? [
                  [
                    "Limits for each account",
                    "Every account has a cap on requests, stored secrets and tokens, so one person can't slow hush down for everyone. Signing up with an email address checks for bots.",
                  ] as const,
                ]
              : []),
            ...(has("accountDeletion")
              ? [
                  [
                    "Deleting your account",
                    "One button deletes your account with every secret in it, and the space they took up is overwritten. Backups that still hold a copy are gone after 14 days.",
                  ] as const,
                ]
              : []),
          ]}
        />
      </Part>

      <Part title="What it does not protect" note="Better to read it here than to find out later.">
        <Facts
          items={[
            [
              "hush can read your values",
              `hush is not end-to-end encrypted, so you are trusting us and the server we run. The server unlocks a value for a moment when it is saved, opened or sent to your app. We chose this so that your app and CI need only a token${vercel ? ", Vercel gets your changes while you are away" : ""}, and a forgotten password doesn't cost you your secrets. With end-to-end encryption only you would hold the key. If you lost it, nobody could get your secrets back.`,
            ],
            has("kms")
              ? [
                  "A server that is taken over",
                  "Someone in control of the running server could ask KMS to unlock values until we cut its access.",
                ]
              : [
                  "A server that is taken over",
                  "The server holds the master key while it runs. Someone in full control of it could unlock what is stored.",
                ],
            [
              "What only HTTPS protects",
              "Your password when you sign in, a new token when it is shown, and everything the hush command sends or receives.",
            ],
            [
              "A dashboard that is tampered with",
              "Encrypting in your browser tab keeps values out of servers and logs on the way. It does not help against someone who can change the code of the dashboard itself. They could read what you open or type.",
            ],
            [
              "Names are not encrypted",
              "Project names, key names such as STRIPE_KEY, email addresses and the log are readable in the database. Don't put a secret in a name.",
            ],
            ...(vercel
              ? [
                  [
                    "Copies in Vercel",
                    "If you connect Vercel, linked projects keep a second copy of their secrets there, saved so that nobody can read it back in Vercel's dashboard. hush stores no Vercel token. It asks for one that lasts an hour each time, so someone in control of our server could change variables in connected projects, or deploy them again, until we cut its access.",
                  ] as const,
                ]
              : []),
            [
              "Your own app",
              "Once your app has a value, anything running inside that app can read it. Use separate values for development and production.",
            ],
          ]}
        />
      </Part>

      <Part title="Check it yourself">
        <p>
          You shouldn't have to take our word for any of this.{" "}
          {sourceUrl ? (
            <>
              <a href={sourceUrl} className="text-accent-text underline underline-offset-4">
                Read hush's code on GitHub
              </a>
              , or run your own copy.
            </>
          ) : (
            "We are getting hush's source code ready to publish, so that anyone can read how it works and run their own copy."
          )}
        </p>
      </Part>

      <Part title="Found a problem?">
        <p>
          Write to <Contact />. Please give us a chance to fix it before you publish, and only test with your own
          account.
        </p>
        <p>
          What we store about you is on the{" "}
          <Link href="/privacy" className="text-accent-text underline underline-offset-4">
            privacy page
          </Link>
          .
        </p>
      </Part>
    </Article>
  );
}
