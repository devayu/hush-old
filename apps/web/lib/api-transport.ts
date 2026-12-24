import http from "node:http";
import https from "node:https";

/**
 * `fetch` for calls to the hush API. Node 26's own fetch puts every request on one HTTP/2 connection and keeps
 * using it after it has gone silent, which happens when the host pauses this server. All pages then time out
 * together. Here requests have their own HTTP/1.1 connections, an idle one is dropped early, and a read that
 * gets no answer is asked again on a new connection.
 */
const IDLE_MS = 10_000;
/** How long a read stays without an answer before it is asked again beside the first one. */
const SILENT_MS = [1_200, 1_500, 1_500, 1_500, 1_500];
/** The pause after an error. */
const PAUSE_MS = 300;

const agents = {
  "http:": new http.Agent({ keepAlive: true, timeout: IDLE_MS, scheduling: "lifo" }),
  "https:": new https.Agent({ keepAlive: true, timeout: IDLE_MS, scheduling: "lifo" }),
};

type Call = { url: URL; method: string; headers: Record<string, string>; body?: Uint8Array; signal?: AbortSignal };

const NO_BODY = new Set([204, 205, 304]);

/** `fresh` opens a connection of its own. */
function send({ url, method, headers, body, signal }: Call, fresh: boolean): Promise<Response> {
  return new Promise((resolve, reject) => {
    const protocol = url.protocol === "http:" ? "http:" : "https:";
    const request = (protocol === "http:" ? http : https).request(url, {
      method,
      headers,
      signal,
      agent: fresh ? false : agents[protocol],
    });
    // The same error `fetch` gives, so callers can tell a timeout from a refused connection.
    const fail = (e: Error) => reject(signal?.aborted ? signal.reason : e);
    request.on("error", fail);
    request.on("response", (res) => {
      const parts: Buffer[] = [];
      res.on("data", (part: Buffer) => parts.push(part));
      res.on("error", fail);
      res.on("end", () => {
        const out = new Headers();
        for (let i = 0; i < res.rawHeaders.length; i += 2) {
          out.append(res.rawHeaders[i] as string, res.rawHeaders[i + 1] as string);
        }
        const status = res.statusCode ?? 502;
        resolve(new Response(NO_BODY.has(status) ? null : Buffer.concat(parts), { status, headers: out }));
      });
    });
    request.end(body);
  });
}

/** The host's own answer while no API is running. Everything the API sends itself has a request id. */
function isHostAnswer(res: Response): boolean {
  if (res.headers.has("x-request-id")) return false;
  return res.status === 502 || res.status === 503 || res.status === 504 || res.headers.has("x-railway-fallback");
}

async function sendToApi(call: Call, fresh: boolean): Promise<Response> {
  const res = await send(call, fresh);
  if (isHostAnswer(res)) throw new Error(`no API behind the host (${res.status})`);
  return res;
}

/**
 * Asks until the API answers or `signal` says that time is up. While a new version of the API starts, for about
 * five seconds, the host answers with errors or leaves requests hanging, even after the API is back. So a new
 * question is sent beside a silent one, and the first answer counts. `ms` is how long that one took.
 */
export function read(call: Call & { signal: AbortSignal }): Promise<{ res: Response; ms: number }> {
  return new Promise((resolve, reject) => {
    const done = new AbortController();
    const signal = AbortSignal.any([call.signal, done.signal]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let silences = 0;

    const finish = () => {
      clearTimeout(timer);
      call.signal.removeEventListener("abort", giveUp);
      // Closes the connections that are still silent, so nobody uses them again.
      done.abort();
    };
    const giveUp = () => {
      finish();
      reject(call.signal.reason);
    };
    const askIn = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => ask(true), ms);
    };
    const ask = (fresh: boolean) => {
      const started = performance.now();
      const wait = SILENT_MS[silences];
      if (wait !== undefined) {
        silences++;
        askIn(wait);
      }
      sendToApi({ ...call, signal }, fresh).then(
        (res) => {
          finish();
          resolve({ res, ms: Math.round(performance.now() - started) });
        },
        () => {
          if (!signal.aborted) askIn(PAUSE_MS);
        },
      );
    };

    if (call.signal.aborted) return giveUp();
    call.signal.addEventListener("abort", giveUp);
    ask(false);
  });
}

/** Reads the whole answer before it resolves. Redirects are never followed. A read without a `signal` gets 8 s. */
export const apiTransport = (async (input: string | URL, init: RequestInit = {}) => {
  const method = init.method ?? "GET";
  const body =
    init.body === undefined || init.body === null
      ? undefined
      : new Uint8Array(await new Response(init.body).arrayBuffer());
  const headers = Object.fromEntries(new Headers(init.headers));
  if (body) headers["content-length"] = String(body.byteLength);
  const call: Call = { url: new URL(input), method, headers, body, signal: init.signal ?? undefined };
  // A write is sent once, because nobody can tell whether it arrived, and never on a connection that may be gone.
  if (method !== "GET" && method !== "HEAD") return sendToApi(call, true);
  return (await read({ ...call, signal: init.signal ?? AbortSignal.timeout(8000) })).res;
}) as typeof fetch;
