import { join } from "node:path";

export type App = { app: { fetch: (req: Request) => Response | Promise<Response> } };
export type User = { orgSlug: string; cookie: string; token: string };
export type ApiHelpers = {
  TEST_PASSWORD: string;
  makeTestApp: () => App;
  seedUser: (t: App, email: string) => Promise<User>;
  browser: (
    t: App,
    cookie: string,
  ) => { post: (path: string, body: Record<string, unknown>) => Promise<{ status: number }> };
};

/** The real API, in memory, with one user. Imported by path: the CLI must not depend on it. */
export async function startApi() {
  const api = (await import(join(import.meta.dir, "../../api/test/helpers.ts"))) as ApiHelpers;
  const t = api.makeTestApp();
  const me = await api.seedUser(t, "me@x.dev");
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => t.app.fetch(req) });
  return { api, t, me, server, url: `http://127.0.0.1:${server.port}` };
}
