import type { Metadata } from "next";
import { getAuthConfig } from "@/lib/auth-config";
import { Article, Contact, Facts, Part } from "../article";
import { countsVisits, features, operator } from "../site";

export const metadata: Metadata = {
  title: "Privacy · hush",
  description: "What hush stores about you, who else handles it, and how long it stays.",
};

export default async function PrivacyPage() {
  const [has, { vercel }] = await Promise.all([features(), getAuthConfig()]);
  return (
    <Article
      title="Privacy"
      intro={`hush is run by ${operator}. We store what it takes to keep your secrets and show you who used them. There are no ads, we don't follow you around the web, and we don't sell data.`}
    >
      <Part title="What we store">
        <Facts
          items={[
            [
              "Your account",
              "Your name, email address, a hash of your password, the public half of any passkeys you add, and your authenticator setup if you turn it on. If you connect GitHub, your GitHub account ID. We throw away the access token it sends.",
            ],
            [
              "Your secrets",
              "The values, encrypted. Project names, environment names and key names are stored as plain text.",
            ],
            [
              "Activity",
              "Sign-ins, opened secrets, exports and changes, with the time, IP address and the browser or tool used. For tokens we also keep the networks they were used from. The same goes for someone who opens or answers a link that asks for a key. This is how the audit log and the alert emails work.",
            ],
            ...(countsVisits
              ? [
                  [
                    "Visits, to see if people use hush",
                    "hush has no admin panel for following its users. To see if people find it and sign up, we count visits to the public, sign-in and sign-up pages. A visit is the page, the site you came from, and your rough location, browser and device type. It uses no cookies and isn't linked to your account. Nothing you open after signing in is counted.",
                  ] as const,
                ]
              : []),
            ...(vercel
              ? [
                  [
                    "Your Vercel connection",
                    "Only if you connect one: the name and ID of your Vercel team, the names of linked projects, and which keys were sent when.",
                  ] as const,
                ]
              : []),
          ]}
        />
      </Part>

      <Part title="Who else handles it" note="hush runs on these companies' services.">
        <Facts
          items={[
            ["Railway", "Runs the hush server and holds the database and the encrypted backups."],
            ...(has("kms") ? [["Google Cloud", "Holds the master key. It never receives your values."] as const] : []),
            [
              "Vercel",
              `Serves this website and the dashboard. Requests pass through it. Secret values you open or save there are encrypted between your browser and the hush server.${
                countsVisits ? " It also counts the visits to our public pages." : ""
              }${
                vercel
                  ? " If you connect your own Vercel team, hush also sends the secrets of linked projects there."
                  : ""
              }`,
            ],
            ["Resend", "Delivers our emails. It sees your address and the message, never a secret value."],
            [
              "Cloudflare",
              has("accountLimits")
                ? "Answers the lookup that turns our web address into a server. On the sign-up page it also checks for bots, using your IP address and details of your browser."
                : "Answers the lookup that turns our web address into a server.",
            ],
            ["Fontshare", "Serves one of our fonts, so your browser sends it your IP address when a page loads."],
            ["GitHub", "Only if you choose to sign in with it."],
          ]}
        />
        <p>These companies may process data outside your country.</p>
      </Part>

      <Part title="Cookies">
        <p>
          We only use cookies that hush needs to work. One keeps you signed in for up to 14 days after your last visit.
          One remembers this browser for a year, so we can email you about a new one. If you choose to trust a device, a
          third skips the authenticator there for 30 days. After the guided setup, one remembers for a year that you
          finished or skipped it. Your light or dark theme, and that you have seen the opening animation, are saved in
          your browser and not sent to us.
        </p>
      </Part>

      <Part title="How long it stays">
        <p>
          Your account and secrets stay until you delete them. The last 10 versions of a value are kept so that you can
          restore them. A deleted project is hidden at once and erased after 30 days. Backups are overwritten after 14
          days. The audit log can&apos;t be trimmed, so it stays as long as your account does and goes with it. After
          that we keep one line saying that an account was deleted and when, without your name or email. Failed sign-ins
          with an address that has no account are kept too.
        </p>
      </Part>

      <Part title="Your choices">
        <p>
          You can save your secrets with the command line and your audit log from the dashboard at any time.{" "}
          {has("accountDeletion")
            ? "You can delete your account and everything in it from the account menu."
            : "We delete accounts by hand when you ask."}{" "}
          To see, correct or delete what we hold about you, write to <Contact />.
        </p>
        <p>If this page changes in a way that affects you, we will email you before it takes effect.</p>
      </Part>
    </Article>
  );
}
