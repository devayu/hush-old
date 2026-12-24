import { createHmac } from "node:crypto";
import type { VercelEnvItem } from "@hush/shared";

type Item = VercelEnvItem & { id: string; value?: string };
type Deployment = {
  id: string;
  target: string;
  createdAt: number;
  readyState: string;
  built?: Record<string, unknown>;
};
type Project = {
  id: string;
  name: string;
  env: Item[];
  deployments: Deployment[];
  live?: Deployment;
  named?: Deployment;
};

export const VERCEL = { slug: "hush", clientId: "oac_test", clientSecret: "vercel-client-secret" };

/** Stands in for vercel.com and api.vercel.com. Also used by hand to look at the pages in a browser. */
export function fakeVercel(opts: { port?: number; redirectUri?: string } = {}) {
  const redirectUri = opts.redirectUri ?? "http://localhost:3000/vercel/callback";
  const projects = new Map<string, Project>();
  const codes = new Map<string, string>();
  const installations = new Map<string, { teamId: string | null }>();
  const tokens = new Map<string, string>();
  /** Every installation there ever was. Vercel shows and changes only variables that came from one of them. */
  const ours = new Set<string>();
  const isOurs = (e: Item) => ours.has(e.configurationId ?? "");
  const calls: string[] = [];
  const state = {
    team: { id: "team_1", name: "Acme" } as { id: string; name: string } | null,
    /** Keys Vercel refuses. */
    refuse: new Set<string>(),
    /** Answers every API call with this status. */
    down: 0,
    /** Whether the person approved that hush may see and start deployments. */
    mayDeploy: true,
    /** Runs before a save is answered. */
    beforeSave: undefined as (() => void | Promise<void>) | undefined,
  };
  let n = 0;
  const id = (prefix: string) => `${prefix}_${++n}`;
  const fail = (status: number, code: string, extra: object = {}) =>
    Response.json({ error: { code, message: `about ${code}`, ...extra } }, { status });

  function addProject(name: string, env: Partial<Item>[] = []): Project {
    const project: Project = {
      id: id("prj"),
      name,
      env: env.map((e) => ({ id: id("env"), key: "KEY", type: "encrypted", target: ["production"], ...e })),
      deployments: [],
    };
    projects.set(project.id, project);
    return project;
  }

  function deploy(project: Project, readyState = "READY", createdAt = Date.now()): Deployment {
    const d = { id: id("dpl"), target: "production", createdAt, readyState: "BUILDING" };
    project.deployments.unshift(d);
    project.named = d;
    finish(project, readyState);
    return d;
  }

  /** Ends the newest build. */
  function finish(project: Project, readyState = "READY"): void {
    const d = project.deployments[0];
    if (!d) return;
    d.readyState = readyState;
    if (readyState !== "READY") return;
    d.built = Object.fromEntries(project.env.map((e) => [e.key, e.value]));
    project.live = d;
  }

  /** What the person gets back after approving hush on vercel.com. */
  function install(): { code: string; installationId: string } {
    const installationId = id("icfg");
    const code = id("code");
    installations.set(installationId, { teamId: state.team?.id ?? null });
    ours.add(installationId);
    codes.set(code, installationId);
    return { code, installationId };
  }

  async function api(req: Request, url: URL): Promise<Response> {
    const token = req.headers.get("authorization")?.replace("Bearer ", "") ?? "";
    const installationId = tokens.get(token);
    if (!installationId) return fail(401, "invalid_token");
    if (!installations.has(installationId)) return fail(403, "integration_configuration_disabled");
    if (url.searchParams.get("teamId") !== (installations.get(installationId)?.teamId ?? null)) {
      return fail(403, "forbidden");
    }
    if (state.down) return fail(state.down, "internal_server_error");
    const path = url.pathname.split("/").slice(1);
    if (path[1] === "teams") return Response.json(state.team);
    if (path[1] === "projects" && path.length === 2) {
      return Response.json({ projects: [...projects.values()].map(({ id, name }) => ({ id, name })), pagination: {} });
    }
    if (path[1] === "deployments") {
      const { deploymentId } = req.method === "POST" ? ((await req.json()) as { deploymentId?: string }) : {};
      if (req.method === "GET") {
        if (!state.mayDeploy) return fail(403, "forbidden");
        const list = projects.get(url.searchParams.get("projectId") ?? "")?.deployments ?? [];
        return Response.json({
          deployments: list.map(({ id: uid, createdAt: created, ...rest }) => ({ uid, created, ...rest })),
        });
      }
      const of = [...projects.values()].find((p) => p.deployments.some((d) => d.id === deploymentId));
      if (!of || !state.mayDeploy) return fail(404, "deployment_not_found");
      return Response.json(deploy(of, "BUILDING"));
    }
    const project = projects.get(path[2] ?? "");
    if (path[1] !== "projects" || !project) return fail(404, "not_found");
    if (path.length === 3) {
      const { id, name, named, deployments } = project;
      return Response.json({ id, name, targets: named ? { production: named } : {}, latestDeployments: deployments });
    }
    if (req.method === "GET") {
      return Response.json({ envs: project.env.filter(isOurs).map(({ value: _, ...item }) => item) });
    }
    if (req.method === "DELETE") {
      const at = project.env.findIndex((e) => e.id === path[4]);
      if (at < 0) return fail(404, "not_found");
      if (!isOurs(project.env[at] as Item)) return fail(403, "forbidden");
      project.env.splice(at, 1);
      return Response.json([]);
    }
    const created: unknown[] = [];
    const failed: unknown[] = [];
    for (const item of (await req.json()) as Item[]) {
      if (state.refuse.has(item.key)) {
        failed.push({ error: { code: "ENV_REFUSED", envVarKey: item.key, value: item.value } });
        continue;
      }
      const same = project.env.find((e) => e.key === item.key && [e.target].flat().includes([item.target].flat()[0]));
      if (same && !isOurs(same)) {
        failed.push({ error: { code: "ENV_CONFLICT", key: "key", envVarKey: item.key } });
        continue;
      }
      if (same) Object.assign(same, item);
      else project.env.push({ ...item, id: id("env"), configurationId: installationId });
      created.push(item.key);
    }
    await state.beforeSave?.();
    return Response.json({ created, failed }, { status: created.length > 0 ? 201 : 400 });
  }

  const server = Bun.serve({
    port: opts.port ?? 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === `/integrations/${VERCEL.slug}/new`) {
        const { code, installationId } = install();
        const back = new URL(redirectUri);
        for (const [k, v] of Object.entries({
          code,
          configurationId: installationId,
          teamId: state.team?.id ?? "",
          state: url.searchParams.get("state") ?? "",
          next: "https://vercel.com/done",
          source: "external",
        })) {
          back.searchParams.set(k, v);
        }
        return Response.redirect(back.href, 302);
      }
      calls.push(`${req.method} ${url.pathname}`);
      if (url.pathname !== "/v2/oauth/access_token") return api(req, url);
      const form = new URLSearchParams(await req.text());
      if (form.get("client_id") !== VERCEL.clientId || form.get("client_secret") !== VERCEL.clientSecret) {
        return Response.json({ error: "invalid_client" }, { status: 401 });
      }
      const code = form.get("code");
      let installationId = form.get("installation_id") ?? "";
      if (code) {
        if (form.get("redirect_uri") !== redirectUri) {
          return Response.json({ error: "redirect_uri_mismatch" }, { status: 400 });
        }
        installationId = codes.get(code) ?? "";
        codes.delete(code);
      }
      const installation = installations.get(installationId);
      if (!installation) return Response.json({ error: "invalid_grant" }, { status: 400 });
      const token = id("vct");
      tokens.set(token, installationId);
      return Response.json({
        access_token: token,
        expires_in: 3600,
        installation_id: installationId,
        user_id: "usr_1",
        team_id: installation.teamId,
      });
    },
  });

  return {
    url: `http://127.0.0.1:${server.port}`,
    state,
    projects,
    installations,
    calls,
    addProject,
    deploy,
    finish,
    install,
    uninstall: (installationId: string) => void installations.delete(installationId),
    expireTokens: () => tokens.clear(),
    /** Body and headers of a webhook, signed the way Vercel signs it. */
    event(type: string, payload: object, secret = VERCEL.clientSecret) {
      const body = JSON.stringify({ id: id("evt"), type, createdAt: Date.now(), payload });
      return {
        method: "POST",
        body,
        headers: {
          "content-type": "application/json",
          "x-vercel-signature": createHmac("sha1", secret).update(body).digest("hex"),
        },
      };
    },
    stop: () => server.stop(true),
  };
}

export type FakeVercel = ReturnType<typeof fakeVercel>;
