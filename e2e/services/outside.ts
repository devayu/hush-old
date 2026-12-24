import { fakeVercel, VERCEL } from "../../apps/api/test/fake-vercel";

/**
 * Everything hush talks to on the internet, in one process: Resend, Cloudflare, GitHub and Vercel. The API is
 * pointed here by `api-preload.ts`. Tests read and steer it through `/control`.
 */
export type Mail = { to: string; title: string; body: string; code: string | null };

const mails: Mail[] = [];
const vercel = fakeVercel({ redirectUri: `${process.env.HUSH_UI_ORIGIN}/vercel/callback` });

type Profile = { id: number; login: string; email: string; verified: boolean };
/** The "code" GitHub sends back is the profile itself, so nothing has to be stored. */
const profile = (token: string) => JSON.parse(Buffer.from(token, "base64url").toString()) as Profile;

async function control(path: string, req: Request): Promise<Response> {
  const body = req.method === "POST" ? await req.json() : {};
  switch (path) {
    case "mail":
      return Response.json(mails);
    case "vercel/project": {
      const { id } = vercel.addProject(body.name, body.env);
      const project = vercel.projects.get(id);
      if (project && body.deployed) vercel.deploy(project);
      return Response.json({ id });
    }
    case "vercel/projects":
      return Response.json([...vercel.projects.values()]);
    case "vercel/finish": {
      const project = vercel.projects.get(body.id);
      if (project) vercel.finish(project, body.state);
      return Response.json({});
    }
    case "vercel/state":
      Object.assign(vercel.state, body, body.refuse && { refuse: new Set(body.refuse) });
      return Response.json({});
    case "vercel/installation":
      return Response.json([...vercel.installations.keys()].at(-1));
    case "vercel/uninstall":
      vercel.uninstall(body.id);
      vercel.expireTokens();
      return Response.json({});
    case "vercel/event": {
      const event = vercel.event(body.type, body.payload, body.secret);
      return Response.json({ headers: event.headers, body: event.body });
    }
  }
  return new Response(null, { status: 404 });
}

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    const url = new URL(req.url);
    const [, host, ...rest] = url.pathname.split("/");
    const path = rest.join("/");
    const bearer = req.headers.get("authorization")?.replace(/^\w+ /, "") ?? "";
    if (host === "control") return control(path, req);
    if (host === "api.resend.com") {
      const { to, template } = (await req.json()) as {
        to: string | string[];
        template: { variables: Record<string, string> };
      };
      const v = template.variables;
      mails.push({
        to: [to].flat()[0] ?? "",
        title: v.TITLE ?? "",
        body: v.BODY ?? v.INTRO ?? "",
        code: v.CODE ?? null,
      });
      return Response.json({ id: crypto.randomUUID() });
    }
    if (host === "challenges.cloudflare.com") {
      const { response } = (await req.json()) as { response: string };
      return Response.json(
        response === "human" ? { success: true } : { success: false, "error-codes": ["invalid-input-response"] },
      );
    }
    if (host === "github.com") {
      const text = await req.text();
      const code = text.startsWith("{") ? JSON.parse(text).code : new URLSearchParams(text).get("code");
      return Response.json({ access_token: code, token_type: "bearer", scope: "user:email" });
    }
    if (path === "user/emails") {
      const { email, verified } = profile(bearer);
      return Response.json([{ email, verified, primary: true, visibility: "public" }]);
    }
    if (path === "user") {
      const { id, login, email } = profile(bearer);
      return Response.json({ id, login, name: login, email, avatar_url: "" });
    }
    return new Response(null, { status: 404 });
  },
});

process.stdout.write(
  `${JSON.stringify({ url: `http://127.0.0.1:${server.port}`, vercelUrl: vercel.url, vercel: VERCEL })}\n`,
);
