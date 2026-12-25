import { type ChildProcess, execFile, spawn } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import { defineService } from "e2e";
import type { Mail } from "./outside.ts";
import { type RelayMode, startRelay } from "./relay.ts";

export const WEB_PORT = Number(process.env.HUSH_E2E_PORT ?? 3210);
/** The same dashboard, but behind a relay that tests can break. Only `outage.e2e.ts` uses it. */
const FLAKY_WEB_PORT = WEB_PORT + 1;
const ORIGIN = `http://localhost:${WEB_PORT}`;

const REPO = resolve(import.meta.dirname, "../..");
const API = join(REPO, "apps/api/src/index.ts");
const ADMIN = join(REPO, "apps/api/src/admin.ts");
const NEXT = join(REPO, "apps/web/node_modules/.bin/next");
const PRELOAD = join(import.meta.dirname, "api-preload.ts");
const exec = promisify(execFile);

type Cookie = { name: string; value: string };
export type User = { email: string; password: string; org: string; ip: string; cookies: Cookie[] };
type Answer = { status: number; body: unknown };

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as { port: number };
  server.close();
  await once(server, "close");
  return port;
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill();
  await once(child, "exit");
}

const key = () => randomBytes(32).toString("base64");
/** Sign-in limits count per address, so everyone in a test run gets their own. */
export const randomIp = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

/**
 * A real API with its own keys and an empty database, in a folder that is deleted afterwards. It is set up like
 * production: open sign-up with a bot check, email, GitHub and Vercel, all answered by `outside.ts`.
 */
export const hush = defineService({
  async *start({ signal }) {
    // Also the working directory: bun would load the repo's own .env.local from there.
    const dir = await mkdtemp(join(tmpdir(), "hush-e2e-"));
    const children: ChildProcess[] = [];
    const base = { PATH: process.env.PATH ?? "", HOME: dir };
    const run = (cmd: string, args: string[], env: Record<string, string>) => {
      const child = spawn(cmd, args, { cwd: dir, env, stdio: ["ignore", "ignore", "inherit"] });
      children.push(child);
      return child;
    };
    async function ready(child: ChildProcess, url: string) {
      for (;;) {
        signal.throwIfAborted();
        if (child.exitCode !== null) throw new Error(`${url} stopped with code ${child.exitCode}`);
        // Any answer will do: the locked API says 503.
        if (await fetch(url).then(Boolean, () => false)) return;
        await setTimeout(100);
      }
    }

    let relay: Awaited<ReturnType<typeof startRelay>> | undefined;
    try {
      const outsideProcess = spawn("bun", [join(import.meta.dirname, "outside.ts")], {
        cwd: dir,
        env: { ...base, HUSH_UI_ORIGIN: ORIGIN },
        stdio: ["ignore", "pipe", "inherit"],
      });
      children.push(outsideProcess);
      const [line] = await once(outsideProcess.stdout, "data", { signal });
      const outside = JSON.parse(String(line)) as {
        url: string;
        vercelUrl: string;
        vercel: { slug: string; clientId: string; clientSecret: string };
      };

      const [port, lockedPort] = [await freePort(), await freePort()];
      const apiUrl = `http://127.0.0.1:${port}`;
      const lockedUrl = `http://127.0.0.1:${lockedPort}`;
      const proxySecret = randomBytes(32).toString("hex");
      const env = {
        ...base,
        PORT: String(port),
        HUSH_DB_PATH: join(dir, "hush.db"),
        HUSH_MASTER_KEYS: `e2e:${key()}`,
        HUSH_PROXY_SECRET: proxySecret,
        BETTER_AUTH_SECRET: key(),
        HUSH_UI_ORIGIN: ORIGIN,
        HUSH_SIGNUP: "open",
        HUSH_LOG_LEVEL: "error",
        RESEND_API_KEY: "re_e2e",
        HUSH_EMAIL_FROM: "hush <hush@hush.test>",
        GITHUB_CLIENT_ID: "github-e2e",
        GITHUB_CLIENT_SECRET: "github-e2e-secret",
        TURNSTILE_SITE_KEY: "turnstile-e2e",
        TURNSTILE_SECRET_KEY: "turnstile-e2e-secret",
        VERCEL_INTEGRATION_SLUG: outside.vercel.slug,
        VERCEL_CLIENT_ID: outside.vercel.clientId,
        VERCEL_CLIENT_SECRET: outside.vercel.clientSecret,
        HUSH_DEV_VERCEL_API: outside.vercelUrl,
        HUSH_DEV_VERCEL_SITE: outside.vercelUrl,
        E2E_OUTSIDE_URL: outside.url,
      };
      await ready(run("bun", ["--preload", PRELOAD, API], env), `${apiUrl}/healthz`);
      await ready(
        run("bun", ["--preload", PRELOAD, API], {
          // Without Vercel: two APIs on one database would both try to send there.
          ...Object.fromEntries(Object.entries(env).filter(([name]) => !name.includes("VERCEL"))),
          PORT: String(lockedPort),
          HUSH_MASTER_KEYS: `e2e:${key()}`,
        }),
        `${lockedUrl}/healthz`,
      );
      const broken = await startRelay(apiUrl, lockedUrl);
      relay = broken;
      await ready(
        run(NEXT, ["start", join(REPO, "apps/web"), "--port", String(FLAKY_WEB_PORT)], {
          ...base,
          HUSH_API_URL: broken.url,
          HUSH_PROXY_SECRET: proxySecret,
        }),
        `http://localhost:${FLAKY_WEB_PORT}/login`,
      );

      const control = async (path: string, body?: object): Promise<unknown> => {
        const res = await fetch(`${outside.url}/control/${path}`, {
          method: body ? "POST" : "GET",
          body: body && JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`${path}: ${res.status}`);
        return res.json();
      };
      const cookieHeader = (user: User) => user.cookies.map((c) => `${c.name}=${c.value}`).join("; ");

      /** A call to the API: as someone with an API token, or the way the dashboard makes it for a signed-in user. */
      async function call(
        who: string | User | null,
        method: string,
        path: string,
        body?: object,
        ip?: string,
      ): Promise<Answer> {
        const headers: Record<string, string> = body ? { "content-type": "application/json" } : {};
        if (ip) headers["x-forwarded-for"] = ip;
        if (typeof who === "string") headers.authorization = `Bearer ${who}`;
        else if (who) {
          headers.cookie = cookieHeader(who);
          headers.origin = ORIGIN;
          headers["x-hush-proxy-secret"] = proxySecret;
          headers["x-hush-client-ip"] = who.ip;
        }
        const res = await fetch(apiUrl + path, { method, headers, body: body && JSON.stringify(body) });
        const text = await res.text();
        return { status: res.status, body: text ? JSON.parse(text) : null };
      }

      async function signIn(user: User): Promise<User> {
        const res = await fetch(`${apiUrl}/api/auth/sign-in/email`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin: ORIGIN,
            "x-hush-proxy-secret": proxySecret,
            "x-hush-client-ip": user.ip,
          },
          body: JSON.stringify({ email: user.email, password: user.password }),
        });
        if (!res.ok) throw new Error(`sign-in answered ${res.status}: ${await res.text()}`);
        const cookies = res.headers.getSetCookie().map((c) => {
          const pair = c.split(";")[0] ?? "";
          const at = pair.indexOf("=");
          return { name: pair.slice(0, at), value: pair.slice(at + 1) };
        });
        return { ...user, cookies };
      }

      // One at a time, like a person: each is a process of its own that writes to the database.
      let last: Promise<unknown> = Promise.resolve();
      function admin(args: string[], input = ""): Promise<string> {
        const next = last.then(async () => {
          const done = exec("bun", [ADMIN, ...args], { cwd: dir, env, timeout: 20_000 });
          // On stdin, so a password is not in the process list.
          done.child.stdin?.end(input);
          return (await done).stdout;
        });
        last = next.catch(() => {});
        return next;
      }

      yield {
        apiUrl,
        proxySecret,
        flakyWebUrl: `http://localhost:${FLAKY_WEB_PORT}`,

        /** The commands an administrator has on the server. */
        admin,
        /** A new account, signed in on one device. */
        createUser: async (name: string): Promise<User> => {
          const id = randomBytes(4).toString("hex");
          const user = {
            email: `${name}-${id}@hush.test`,
            password: `password-${randomBytes(9).toString("base64url")}`,
            org: "",
            ip: randomIp(),
            cookies: [],
          };
          await admin(["create-user", "--email", user.email, "--name", name], `${user.password}\n`);
          const signedIn = await signIn(user);
          const me = (await call(signedIn, "GET", "/v1/me")).body as { orgs: { slug: string }[] };
          return { ...signedIn, org: me.orgs[0]?.slug ?? "" };
        },
        /** The same account on another device. */
        signInAgain: async (user: User): Promise<User> => signIn({ ...user, ip: randomIp(), cookies: [] }),
        canSignIn: async (user: User): Promise<boolean> =>
          signIn({ ...user, ip: randomIp(), cookies: [] }).then(
            () => true,
            () => false,
          ),
        call,

        /** Every mail hush sent to this address, oldest first. */
        mail: async (to: string): Promise<Mail[]> =>
          ((await control("mail")) as Mail[]).filter((m) => m.to.toLowerCase() === to.toLowerCase()),
        vercel: control,

        setFlaky: async (mode: RelayMode) => broken.set(mode),
        flakyConnections: async () => broken.connections(),
      };
    } finally {
      await relay?.stop();
      await Promise.all(children.map(stop));
      await rm(dir, { recursive: true, force: true });
    }
  },
});
