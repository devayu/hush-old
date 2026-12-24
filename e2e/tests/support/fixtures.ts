import { type Browser, test as base } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import type config from "../../e2e.config.ts";
import { randomIp, type User } from "../../services/hush.ts";
import { type Computer, newComputer } from "./computer.ts";

export { expect } from "e2e";
export type { User } from "../../services/hush.ts";

export const unique = (name: string) => `${name}-${crypto.randomUUID().slice(0, 8)}`;

type Secrets = Record<string, string>;
type Project = {
  slug: string;
  /** An API token that may read and change this project. */
  token: string;
  /** What an environment holds now, read from the API. */
  read: (env?: string) => Promise<Secrets>;
  write: (secrets: Secrets, env?: string) => Promise<void>;
};
type TokenOptions = { name?: string; scope?: "read" | "write"; project?: string; env?: string };

type Fixtures = {
  /** Keeps the browser on this machine. */
  offline: undefined;
  /** Gives this browser its own address. Sign-in limits count per address. */
  address: string;
  /** Someone with an account, signed in to this browser. */
  me: User;
  /** Makes a project with secrets, without the dashboard. */
  newProject: (secrets?: Record<string, Secrets>, owner?: User) => Promise<Project>;
  /** Makes an API token, without the dashboard. */
  newToken: (options?: TokenOptions, owner?: User) => Promise<string>;
  computer: Computer;
  /** What the page last copied. The real clipboard is left alone. */
  copied: () => Promise<string | null>;
};

const withServices = base.extend<object, object, typeof config>({});

export const test = withServices.extend<Fixtures>({
  offline: [
    async ({ browser }, use) => {
      // Nothing from the internet. A route added later, such as another `botCheck`, wins over these.
      await browser.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => route.abort());
      // The typeface. Without it the pages use the next font in the list.
      await browser.route("https://cdn.fontshare.com/**", (route) => route.fulfill({ status: 204, body: "" }));
      await botCheck(browser, "human");
      await use(undefined);
    },
    { auto: true },
  ],
  address: [
    async ({ browser }, use) => {
      const ip = randomIp();
      await browser.route("**/api/auth/**", (route) =>
        route.continue({ headers: { ...route.request.headers, "x-forwarded-for": ip } }),
      );
      await use(ip);
    },
    { auto: true },
  ],
  copied: [
    async ({ browser }, use) => {
      await browser.addInitScript(() => {
        const page = window as { copied?: string };
        if (!navigator.clipboard) return;
        navigator.clipboard.write = async ([item]) => {
          page.copied = await (await item?.getType("text/plain"))?.text();
        };
        navigator.clipboard.writeText = async (text) => {
          page.copied = text;
        };
      });
      await use(() => browser.evaluate(() => (window as { copied?: string }).copied ?? null));
    },
    { auto: true },
  ],
  me: async ({ browser, services }, use) => {
    const user = await services.hush.createUser("sam");
    await signInBrowser(browser, user);
    await use(user);
  },
  newToken: async ({ me, services }, use) => {
    await use(async ({ name = unique("token"), scope = "write", project, env } = {}, owner = me) => {
      const { status, body } = await services.hush.call(owner, "POST", `/v1/orgs/${owner.org}/tokens`, {
        name,
        scope,
        project,
        env,
        password: owner.password,
      });
      if (status !== 201) throw new Error(`token: ${status} ${JSON.stringify(body)}`);
      return (body as { token: string }).token;
    });
  },
  newProject: async ({ me, newToken, services }, use) => {
    await use(async (secrets = {}, owner = me) => {
      const slug = unique("app");
      const base = `/v1/orgs/${owner.org}/projects`;
      const made = await services.hush.call(owner, "POST", base, { slug, name: slug });
      if (made.status !== 201) throw new Error(`project: ${made.status} ${JSON.stringify(made.body)}`);
      const token = await newToken({ project: slug }, owner);
      const project: Project = {
        slug,
        token,
        async read(env = "dev") {
          const { status, body } = await services.hush.call(token, "GET", `${base}/${slug}/envs/${env}/export`);
          if (status !== 200) throw new Error(`export: ${status}`);
          return body as Secrets;
        },
        async write(upsert, env = "dev") {
          const path = `${base}/${slug}/envs/${env}/secrets/batch`;
          const { status, body } = await services.hush.call(token, "POST", path, { upsert });
          if (status !== 200) throw new Error(`write: ${status} ${JSON.stringify(body)}`);
        },
      };
      for (const [env, values] of Object.entries(secrets)) await project.write(values, env);
      return project;
    });
  },
  computer: async ({ services }, use) => {
    const computer = await newComputer(services.hush.apiUrl);
    await use(computer);
    await computer.remove();
  },
});

export async function signInBrowser(browser: Browser, user: User) {
  await browser.setCookies(
    user.cookies.map((c) => ({ ...c, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" as const })),
  );
}

/** Fills the sign-in form, the way a person does. */
export async function signInForm(screen: Screen, { email, password }: Pick<User, "email" | "password">) {
  await screen.getByLabel("Email").fill(email);
  await screen.getByLabel("Password").fill(password);
  await screen.getByRole("button", "Sign in").tap();
}

/** Answers "Confirm it's you", which comes before the first secret is opened. */
export async function confirmWithPassword(screen: Screen, password: string) {
  const dialog = screen.getByRole("dialog", "Confirm it's you");
  await dialog.getByLabel("Your password").fill(password);
  await dialog.getByRole("button", "Confirm").tap();
  await dialog.waitFor({ state: "hidden" });
}

/** Opens a menu and chooses an entry. */
export async function choose(screen: Screen, menu: string | RegExp, item: string | RegExp) {
  await screen.getByRole("button", menu).tap();
  await screen.getByRole("menuitem", item).tap();
}

/** Picks a value in one of hush's own select boxes. */
export async function pick(screen: Screen, label: string, option: string) {
  await screen.getByLabel(label).tap();
  await screen.getByRole("option", option).tap();
}

/** Waits for a mail with this title and gives its code or text. */
export async function mailTo(
  services: { hush: { mail: (to: string) => Promise<{ title: string; body: string; code: string | null }[]> } },
  to: string,
  title: string,
) {
  await expect
    .poll(async () => (await services.hush.mail(to)).map((m) => m.title), { message: `mail "${title}" to ${to}` })
    .toContain(title);
  const found = (await services.hush.mail(to)).filter((m) => m.title === title).at(-1);
  if (!found) throw new Error("the mail is gone");
  return found;
}

/**
 * Stands in for Cloudflare's script in the browser. `outside.ts` accepts the answer "human" and refuses any other.
 * `null` is a browser that blocks the script.
 */
export async function botCheck(browser: Browser, answer: "human" | "robot" | null) {
  await browser.route("https://challenges.cloudflare.com/**", (route) =>
    answer === null
      ? route.abort()
      : route.fulfill({
          contentType: "text/javascript",
          body: `window.turnstile = {
            render: (_, o) => (setTimeout(() => o.callback("${answer}"), 0), "widget"),
            reset: () => {},
            remove: () => {},
          };`,
        }),
  );
}

/** Opens an entry of the account menu. */
export const account = (screen: Screen, item: string | RegExp) => choose(screen, /^Account menu/, item);
