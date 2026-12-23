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
    body: "Your hush password was reset. All sessions were signed out and all API tokens were revoked. If this wasn't you, reset your password again and secure your email account.",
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
  github_disconnected: {
    title: "GitHub disconnected",
    body: "GitHub can no longer sign in to your hush account. If this wasn't you, reset your password now.",
  },
} as const;

export type CodePurpose = keyof typeof CODE_COPY;
export type NoticeKind = keyof typeof NOTICE_COPY;

/** Both methods return at once. Delivery runs in the background and never blocks or fails a request. */
export type Mailer = {
  code: (to: string, purpose: CodePurpose, code: string) => void;
  notice: (to: string, kind: NoticeKind) => void;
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
  };
}
