import { isIP } from "node:net";
import { Resend } from "resend";
import type { Config } from "../config";
import type { Logger } from "../log";

/** Published Resend templates. Their HTML lives in `emails/`; only variables are sent from here. */
const TEMPLATES = { code: "hush-code", notice: "hush-notice" } as const;

const CODE_COPY = {
  verify: { title: "Confirm your email", intro: "Enter this code to finish creating your hush account." },
  reset: { title: "Reset your password", intro: "Enter this code to choose a new hush password." },
  confirm: { title: "Confirm it's you", intro: "Enter this code to approve the change you started in hush." },
} as const;

const NOTICE_COPY = {
  account_exists: {
    title: "You already have an account",
    body: "Someone tried to create a hush account with this email. You already have one. Sign in, or reset your password if you forgot it. If this wasn't you, you can ignore this email.",
  },
  password_reset: {
    title: "Your password was reset",
    body: "Your hush password was reset. All sessions were signed out, and all API tokens and passkeys were removed. If you use GitHub to sign in or send secrets to Vercel, connect them again. If this wasn't you, reset your password again and secure your email account.",
  },
  password_changed: {
    title: "Your password was changed",
    body: "Your hush password was changed. If this wasn't you, reset your password now.",
  },
  two_factor_on: {
    title: "Authenticator turned on",
    body: "Your hush account now asks for an authenticator code when you sign in. If this wasn't you, contact the server administrator.",
  },
  two_factor_off: {
    title: "Authenticator turned off",
    body: "Your hush account no longer asks for an authenticator code. If this wasn't you, reset your password now.",
  },
  github_connected: {
    title: "GitHub connected",
    body: "A GitHub account can now sign in to your hush account. If this wasn't you, reset your password and disconnect GitHub.",
  },
  passkey_added: {
    title: "Passkey added",
    body: "A new passkey can now sign in to your hush account. If this wasn't you, reset your password now. That signs out every device and removes every passkey.",
  },
  passkey_removed: {
    title: "Passkey removed",
    body: "A passkey was removed from your hush account and can no longer sign in. If this wasn't you, reset your password now.",
  },
  account_deleted: {
    title: "Your account was deleted",
    body: "Your hush account was deleted, with every project, secret and API token in it. Encrypted backups that still hold a copy are gone after 14 days. This is the last email we'll send you.",
  },
  github_disconnected: {
    title: "GitHub disconnected",
    body: "GitHub can no longer sign in to your hush account. If this wasn't you, reset your password now.",
  },
} as const;

/** Fixed-width UTC, because the reader's time zone is unknown: "23 Dec 2026, 08:12 UTC". */
function when(d: Date): string {
  const [, day, month, year, time] = d.toUTCString().split(" ");
  return `${Number(day)} ${month} ${year}, ${time?.slice(0, 5)} UTC`;
}

/** A token for a day or less also needs the time. */
const expiry = (at: Date, from: Date) =>
  `expires on ${at.getTime() - from.getTime() <= 86_400_000 ? when(at) : when(at).split(",")[0]}`;

/**
 * Templates insert variables as raw HTML and mail apps turn "a.b" into a link. A token name may come from whoever
 * stole a token, so only letters, digits, spaces, "-" and "_" of it are shown.
 */
const plain = (name: string) =>
  name
    .replace(/[^\p{L}\p{N}_-]+/gu, " ")
    .trim()
    .slice(0, 60);
const tokenName = (t: TokenLabel) => `"${plain(t.name)}" (${t.prefix})`;
const from = (ip: string | null) => (ip && isIP(ip) ? ip : "an unknown address");

type TokenLabel = { name: string; prefix: string };
type Seen = { ip: string | null; at: Date };

const TOKEN_ADVICE =
  "If this wasn't you, revoke the token on the API tokens page and change the secrets it can read. If this is expected, you can turn off alerts for this token there.";

const ALERT_COPY = {
  new_device: {
    title: "New device signed in",
    body: (d: Seen & { device: string }) =>
      `${d.device} signed in to your hush account from ${from(d.ip)} on ${when(d.at)}. If this wasn't you, reset your password now. That signs out every device and revokes your API tokens.`,
  },
  token_created: {
    title: "API token created",
    body: (d: Seen & { token: TokenLabel; scope: "read" | "write"; limit: string | null; expiresAt: Date | null }) =>
      `The API token ${tokenName(d.token)} was created from ${from(d.ip)} on ${when(d.at)}. It can ${d.scope === "write" ? "read and change" : "read"} secrets in ${d.limit ?? "all projects"} and ${d.expiresAt ? expiry(d.expiresAt, d.at) : "never expires"}. If this wasn't you, revoke it on the API tokens page and reset your password.`,
  },
  token_new_network: {
    title: "API token used from a new network",
    body: (d: Seen & { token: TokenLabel }) =>
      `The API token ${tokenName(d.token)} was used from ${from(d.ip)} on ${when(d.at)}. It hasn't been used from that network before. ${TOKEN_ADVICE}`,
  },
  token_bulk_read: {
    title: "API token read many secrets",
    body: (d: Seen & { token: TokenLabel; count: number; of: "secrets" | "environments" }) =>
      `The API token ${tokenName(d.token)} read ${d.count} different ${d.of} within an hour, most recently from ${from(d.ip)} on ${when(d.at)}. ${TOKEN_ADVICE}`,
  },
  keys_arrived: {
    title: "The keys you asked for are here",
    body: (d: Seen & { project: string; count: number }) =>
      `Someone used your link from ${from(d.ip)} on ${when(d.at)} and sent ${d.count} ${d.count === 1 ? "key" : "keys"} for the project "${plain(d.project)}". The link no longer works.`,
  },
  vercel_connected: {
    title: "Vercel connected",
    body: (d: Seen & { team: string }) =>
      `Your hush account was connected to the Vercel team "${plain(d.team)}" from ${from(d.ip)} on ${when(d.at)}. hush now sends the secrets of linked projects there. If this wasn't you, disconnect it on the Vercel page in hush and reset your password.`,
  },
  vercel_lost: {
    title: "Vercel disconnected hush",
    body: (d: { team: string }) =>
      `hush can no longer reach the Vercel team "${plain(d.team)}", so changes to your secrets stay in hush only. To send them again, open the Vercel page in hush and connect it again.`,
  },
  vercel_sync_failed: {
    title: "Secrets aren't reaching Vercel",
    body: (d: { project: string }) =>
      `hush tried several times to send the secrets of the project "${plain(d.project)}" to Vercel and could not. Your site keeps the values it already has. hush keeps trying. The Vercel page in hush shows what went wrong.`,
  },
} as const;

export type AlertKind = keyof typeof ALERT_COPY;
export type AlertDetails<K extends AlertKind> = Parameters<(typeof ALERT_COPY)[K]["body"]>[0];

export type CodePurpose = keyof typeof CODE_COPY;
export type NoticeKind = keyof typeof NOTICE_COPY;

/** All methods return at once. Delivery runs in the background and never blocks or fails a request. */
export type Mailer = {
  code: (to: string, purpose: CodePurpose, code: string) => void;
  notice: (to: string, kind: NoticeKind) => void;
  alert: <K extends AlertKind>(to: string, kind: K, details: AlertDetails<K>) => void;
};

export const CODE_TTL_MINUTES = 10;

type SendResult = Awaited<ReturnType<Resend["emails"]["send"]>>;

const retryable = (error: NonNullable<SendResult["error"]>) =>
  error.statusCode === null || error.statusCode === 429 || error.statusCode >= 500;

/** Undefined when email is not configured. Logs template, email id and error name, never the address or the code. */
export function createMailer(
  config: Pick<Config, "email">,
  log: Logger,
  opts: { retryDelaysMs?: number[] } = {},
): Mailer | undefined {
  if (!config.email) return undefined;
  const { apiKey, from } = config.email;
  const resend = new Resend(apiKey);
  const delays = opts.retryDelaysMs ?? [500, 2000];

  async function send(to: string, template: string, subject: string, variables: Record<string, string>) {
    const idempotencyKey = `hush/${crypto.randomUUID()}`;
    for (let attempt = 0; ; attempt++) {
      let failure: string;
      let again = true;
      try {
        const { data, error } = await resend.emails.send(
          { from, to, subject, template: { id: template, variables } },
          { idempotencyKey },
        );
        if (!error) {
          log.info("email_sent", { template, emailId: data.id });
          return;
        }
        failure = error.name;
        again = retryable(error);
      } catch {
        failure = "network";
      }
      const delay = delays[attempt];
      if (!again || delay === undefined) {
        log.error("email_failed", { template, err: failure, attempts: attempt + 1 });
        return;
      }
      await Bun.sleep(delay);
    }
  }

  return {
    code(to, purpose, code) {
      const { title, intro } = CODE_COPY[purpose];
      void send(to, TEMPLATES.code, `${title} · hush`, {
        TITLE: title,
        INTRO: intro,
        CODE: code,
        MINUTES: String(CODE_TTL_MINUTES),
      });
    },
    notice(to, kind) {
      const { title, body } = NOTICE_COPY[kind];
      void send(to, TEMPLATES.notice, `${title} · hush`, { TITLE: title, BODY: body });
    },
    alert(to, kind, details) {
      const { title, body } = ALERT_COPY[kind];
      const text = (body as (d: typeof details) => string)(details);
      void send(to, TEMPLATES.notice, `${title} · hush`, { TITLE: title, BODY: text });
    },
  };
}
