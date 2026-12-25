import { hostname } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import {
  type CliLoginGrant,
  type CliLoginPoll,
  type CliLoginStarted,
  cliLoginContext,
  createSealOpener,
  DEFAULT_API_URL,
} from "@hush/shared";
import { openBrowser } from "../browser";
import {
  credentialsPath,
  findProjectFile,
  isKnownHost,
  nonEmpty,
  normalizeApiUrl,
  PROJECT_FILE,
  type ResolvedOrgContext,
  readCredentials,
  resolveApiUrl,
  resolveOrgContext,
  resolveTokenInfo,
  saveLogin,
} from "../config";
import { CliError, EXIT } from "../errors";
import { ensureOk, getMe, HttpFailure, orgPath, request, toCliError } from "../http";
import { readAllStdin, readHidden, readLine } from "../prompt";

type Opts = { api?: string; token?: boolean };

/** Also keeps out line breaks and quotes: on macOS the token goes to `security` as part of a command line. */
const isToken = (s: string) => /^hush_[A-Za-z0-9_-]{1,200}$/.test(s);

const OLD_API = Symbol("this API has no browser sign-in");

/**
 * `hush login [--token] [--api URL]`: signs in through the browser. With `--token`, or a token on stdin, it
 * keeps that token instead.
 */
export async function login(opts: Opts): Promise<number> {
  const apiUrl = await chooseApi(opts);
  const piped = process.stdin.isTTY ? "" : await readPipedToken();
  if (piped) return await keepToken(apiUrl, piped);
  if (opts.token) {
    if (!process.stdin.isTTY) throw new CliError("no token on stdin", EXIT.usage);
    return await askForToken(apiUrl);
  }
  return await signIn(apiUrl);
}

async function signIn(apiUrl: string): Promise<number> {
  const grant = await signInWithBrowser(apiUrl);
  if (grant !== OLD_API) return await keepGrant(apiUrl, grant);
  if (process.stdin.isTTY) return await askForToken(apiUrl);
  throw new CliError(`${apiUrl} can't sign in through the browser yet; pipe an API token to hush login`, EXIT.usage);
}

/** For commands that can start on a new computer: signs in first when nobody is, or when the sign-in ran out. */
export async function ensureSignedIn(opts: { api?: string; org?: string }): Promise<ResolvedOrgContext> {
  if (nonEmpty(process.env.HUSH_TOKEN)) return await resolveOrgContext(opts);
  const pf = findProjectFile()?.data;
  const apiUrl = nonEmpty(pf?.api) ? await chooseApi(opts) : resolveApiUrl(opts.api, pf);
  if (!(isKnownHost(apiUrl) && (await stillSignedIn(apiUrl)))) await signIn(apiUrl);
  return await resolveOrgContext({ ...opts, api: apiUrl });
}

async function stillSignedIn(apiUrl: string): Promise<boolean> {
  const { token } = await resolveTokenInfo(apiUrl);
  try {
    await ensureOk(await request(apiUrl, token, "/v1/me"));
    return true;
  } catch (e) {
    if (e instanceof HttpFailure && e.status === 401) return false;
    throw toCliError(e);
  }
}

/** A pipe that nobody closes, as coding agents often leave it, looks like a hang without the hint. */
async function readPipedToken(): Promise<string> {
  const hint = setTimeout(() => {
    process.stderr.write(
      "hush: waiting for a token on stdin. To sign in through the browser, run: hush login < /dev/null\n",
    );
  }, 2000);
  try {
    return (await readAllStdin()).trim();
  } finally {
    clearTimeout(hint);
  }
}

async function chooseApi(opts: Opts): Promise<string> {
  const chosen = nonEmpty(opts.api) ?? nonEmpty(process.env.HUSH_API_URL);
  if (chosen) return normalizeApiUrl(chosen);
  const apiUrl = normalizeApiUrl(nonEmpty(findProjectFile()?.data.api) ?? DEFAULT_API_URL);
  if (apiUrl === DEFAULT_API_URL || isKnownHost(apiUrl)) return apiUrl;
  // `.hush.json` comes with the repo, so it alone may not choose who gets the secrets saved from here on.
  if (!process.stdin.isTTY) {
    throw new CliError(`${apiUrl} is only named by ${PROJECT_FILE}; if you trust it, pass --api ${apiUrl}`, EXIT.usage);
  }
  const answer = await readLine(
    `${PROJECT_FILE} in this folder names its own server: ${apiUrl}. Sign in there? [y/N] `,
  );
  if (!/^y(es)?$/i.test(answer.trim())) throw new CliError("not signed in", EXIT.general);
  return apiUrl;
}

async function askForToken(apiUrl: string): Promise<number> {
  const prompt = `API token for ${apiUrl} (create one on the dashboard Tokens page): `;
  return await keepToken(apiUrl, (await readHidden(prompt)).trim());
}

async function keepToken(apiUrl: string, token: string): Promise<number> {
  if (!isToken(token)) throw new CliError("that is not a hush token (expected hush_…)", EXIT.usage);
  const me = await getMe(apiUrl, token);
  const org = me.orgs[0];
  if (!me.token || !org) throw new CliError("the API did not accept this as a token", EXIT.auth);
  await keep(apiUrl, { token, tokenId: me.token.id, orgSlug: org.slug });
  process.stderr.write(`Logged in to ${apiUrl} as ${me.user.email} (org ${org.slug}, token ${me.token.name}).\n`);
  return 0;
}

async function keepGrant(apiUrl: string, grant: CliLoginGrant): Promise<number> {
  const { token, tokenId, orgSlug, email } = grant;
  if (!isToken(token)) throw new CliError(`${apiUrl} did not answer with a hush token`, EXIT.general);
  // This computer's last sign-in is of no use to anyone now.
  const old = readCredentials().hosts[apiUrl]?.login
    ? await resolveTokenInfo(apiUrl, { ...process.env, HUSH_TOKEN: "" }).catch(() => null)
    : null;
  await keep(apiUrl, { token, tokenId, orgSlug, login: true });
  // Its first use, so the dashboard shows this computer as connected.
  await request(apiUrl, token, "/v1/me").catch(() => null);
  if (old?.tokenId) {
    await request(apiUrl, old.token, orgPath(old.credOrgSlug ?? orgSlug, `/tokens/${old.tokenId}`), {
      method: "DELETE",
    }).catch(() => null);
  }
  process.stderr.write(`Logged in to ${apiUrl} as ${email} (org ${orgSlug}).\n`);
  return 0;
}

async function keep(apiUrl: string, entry: Parameters<typeof saveLogin>[1]) {
  if ((await saveLogin(apiUrl, entry)) === "file") {
    process.stderr.write(
      `hush: no system keychain here; your sign-in is in ${credentialsPath()}, only you can read it\n`,
    );
  }
}

/** The answer comes back locked to a key that never leaves this process. */
async function signInWithBrowser(apiUrl: string): Promise<CliLoginGrant | typeof OLD_API> {
  const box = await createSealOpener("login");
  let started: CliLoginStarted;
  try {
    const body = {
      publicKey: box.publicKey,
      device: hostname()
        .replace(/\.local$/, "")
        .slice(0, 255),
    };
    const res = await ensureOk(await request(apiUrl, null, "/cli-login", { method: "POST", body }));
    started = (await res.json()) as CliLoginStarted;
  } catch (e) {
    // An older API knows no such page, or wants a token for it.
    if (e instanceof HttpFailure && (e.status === 404 || e.status === 401)) return OLD_API;
    throw toCliError(e);
  }

  const url = pageUrl(started.url);
  process.stderr.write(
    `Open this page to sign in:\n\n  ${url}\n\nIt must show this code: ${started.code.replace(/[^A-Z-]/g, "")}\n\nWaiting for your answer in the browser…\n`,
  );
  openBrowser(url);

  const deadline = Date.now() + started.expiresInSeconds * 1000;
  const path = `/cli-login/${encodeURIComponent(started.id)}/poll`;
  while (Date.now() < deadline) {
    await sleep(started.pollSeconds * 1000);
    let poll: CliLoginPoll;
    try {
      const res = await ensureOk(
        await request(apiUrl, null, path, { method: "POST", body: { secret: started.secret } }),
      );
      poll = (await res.json()) as CliLoginPoll;
    } catch (e) {
      // A short outage or a limit. The person is still in the browser, so keep asking.
      if (e instanceof HttpFailure && (e.status === 429 || e.status >= 500)) continue;
      throw toCliError(e);
    }
    if (poll.status === "denied") throw new CliError("you refused this sign-in in the browser", EXIT.auth);
    if (poll.status === "expired") break;
    if (poll.status === "approved") {
      return JSON.parse(await box.open(poll.sealed, cliLoginContext(started.id))) as CliLoginGrant;
    }
  }
  throw new CliError("nobody answered in the browser in time; run hush login again", EXIT.auth);
}

function pageUrl(raw: string): string {
  // Also makes sure that nothing but a web address reaches the system's "open".
  normalizeApiUrl(raw);
  return new URL(raw).href;
}
