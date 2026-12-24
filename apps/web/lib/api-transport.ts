import http from "node:http";
import https from "node:https";
import { setTimeout } from "node:timers/promises";

/**
 * `fetch` for calls to the hush API. Node 26's own fetch puts every request on one HTTP/2 connection and keeps
 * using it after it has gone silent, which happens when the host pauses this server. All pages then time out
 * together. Here requests have their own HTTP/1.1 connections, an idle one is dropped early, and a read that
 * gets no answer is asked once more on a new connection.
 */
const IDLE_MS = 10_000;
/** How long a read waits for an answer. A new connection needs several round trips first, so it gets longer. */
const SILENT_MS = { reused: 1_200, fresh: 2_500 };
const PAUSE_MS = 300;

const agents = {
  "http:": new http.Agent({ keepAlive: true, timeout: IDLE_MS, scheduling: "lifo" }),
  "https:": new https.Agent({ keepAlive: true, timeout: IDLE_MS, scheduling: "lifo" }),
};

type Call = { url: URL; method: string; headers: Record<string, string>; body?: Uint8Array; signal?: AbortSignal };

const NO_BODY = new Set([204, 205, 304]);

/** `fresh` opens a connection of its own; `retry` gives up early when no answer has started, to try again. */
function send({ url, method, headers, body, signal }: Call, fresh: boolean, retry = false): Promise<Response> {
  return new Promise((resolve, reject) => {
    const protocol = url.protocol === "http:" ? "http:" : "https:";
    const request = (protocol === "http:" ? http : https).request(url, {
      method,
      headers,
      signal,
      agent: fresh ? false : agents[protocol],
    });
    let silent: ReturnType<typeof globalThis.setTimeout> | undefined;
    if (retry) {
      const giveUp = () => request.destroy(new Error("no answer"));
      // Known as soon as the request has a connection, which is after this function returns.
      request.on("socket", () => {
        silent = globalThis.setTimeout(giveUp, request.reusedSocket ? SILENT_MS.reused : SILENT_MS.fresh);
      });
    }
    request.on("error", (e) => {
      clearTimeout(silent);
      // The same error `fetch` gives, so callers can tell a timeout from a refused connection.
      reject(signal?.aborted ? signal.reason : e);
    });
    request.on("response", (res) => {
      clearTimeout(silent);
      const parts: Buffer[] = [];
      res.on("data", (part: Buffer) => parts.push(part));
      res.on("error", (e) => reject(signal?.aborted ? signal.reason : e));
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
export function isGatewayAnswer(res: Response): boolean {
  if (res.headers.has("x-request-id")) return false;
  return res.status === 502 || res.status === 503 || res.status === 504 || res.headers.has("x-railway-fallback");
}

/** One question, plus one more if the connection turns out to be dead. */
export const askOnce = (async (input: string | URL, init: RequestInit = {}) => {
  const method = init.method ?? "GET";
  const body =
    init.body === undefined || init.body === null
      ? undefined
      : new Uint8Array(await new Response(init.body).arrayBuffer());
  const headers = Object.fromEntries(new Headers(init.headers));
  if (body) headers["content-length"] = String(body.byteLength);
  const call: Call = { url: new URL(input), method, headers, body, signal: init.signal ?? undefined };
  // A write is never sent twice, so it does not risk a connection that may be gone.
  if (method !== "GET" && method !== "HEAD") return send(call, true);
  try {
    return await send(call, false, true);
  } catch (e) {
    if (call.signal?.aborted) throw e;
    return send(call, true);
  }
}) as typeof fetch;

/**
 * Reads the whole answer before it resolves. Redirects are never followed. The API is gone for about five
 * seconds when a new version starts, so a read keeps asking until its `signal` says that time is up. A write
 * fails at once: nobody can tell whether it arrived.
 */
export const apiTransport = (async (input: string | URL, init: RequestInit = {}) => {
  const read = !init.method || init.method === "GET" || init.method === "HEAD";
  for (;;) {
    let failure: unknown;
    try {
      const res = await askOnce(input, init);
      if (!isGatewayAnswer(res)) return res;
      failure = new Error(`no API behind the host (${res.status})`);
    } catch (e) {
      failure = e;
    }
    if (!read || !init.signal || init.signal.aborted) throw failure;
    await setTimeout(PAUSE_MS);
    if (init.signal.aborted) throw init.signal.reason;
  }
}) as typeof fetch;
