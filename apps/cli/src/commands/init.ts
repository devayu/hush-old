import { existsSync } from "node:fs";
import { join } from "node:path";
import { isValidSlug, type ProjectDetailResponse, type ProjectsListResponse } from "@hush/shared";
import { nonEmpty, PROJECT_FILE, type ProjectFile, resolveOrgContext } from "../config";
import { CliError, EXIT } from "../errors";
import { orgPath, requestJson } from "../http";
import { readLine } from "../prompt";
import { saveProjectFile } from "../save";
import { printable } from "../text";

/**
 * `hush init [-p] [-e] [--org] [--force]`.
 * Without `-p`, lists projects and prompts for a number. Verifies project and
 * environment exist, then writes `.hush.json` in cwd (refuses to overwrite
 * without `--force`).
 */
export async function init(opts: {
  api?: string;
  org?: string;
  project?: string;
  env?: string;
  force?: boolean;
}): Promise<number> {
  const path = join(process.cwd(), PROJECT_FILE);
  if (existsSync(path) && !opts.force) {
    throw new CliError(`${PROJECT_FILE} already exists; pass --force to overwrite`, EXIT.usage);
  }

  const ctx = await resolveOrgContext({ api: opts.api, org: opts.org });

  let project = nonEmpty(opts.project) ?? nonEmpty(process.env.HUSH_PROJECT);
  if (!project) {
    const list = await requestJson<ProjectsListResponse>(ctx.apiUrl, ctx.token, orgPath(ctx.org, "/projects"));
    if (list.projects.length === 0) {
      throw new CliError(`no projects found in org "${ctx.org}"; create one in the dashboard first`, EXIT.general);
    }
    process.stderr.write("Select a project:\n");
    for (let i = 0; i < list.projects.length; i++) {
      const p = list.projects[i];
      if (!p) continue;
      const label = p.name && p.name !== p.slug ? `${p.slug} (${printable(p.name)})` : p.slug;
      process.stderr.write(`  ${i + 1}) ${label}\n`);
    }
    const answer = (await readLine("Project number [1]: ")).trim();
    const idx = answer === "" ? 1 : Number(answer);
    if (!Number.isInteger(idx) || idx < 1 || idx > list.projects.length) {
      throw new CliError(`invalid selection: ${answer || "(empty)"}`, EXIT.usage);
    }
    const chosen = list.projects[idx - 1];
    if (!chosen) throw new CliError("invalid selection", EXIT.usage);
    project = chosen.slug;
  }

  if (!isValidSlug(project)) throw new CliError(`invalid slug: ${project}`, EXIT.usage);

  const detail = await requestJson<ProjectDetailResponse>(
    ctx.apiUrl,
    ctx.token,
    orgPath(ctx.org, `/projects/${encodeURIComponent(project)}`),
  );

  const environment = nonEmpty(opts.env) ?? nonEmpty(process.env.HUSH_ENV) ?? "dev";
  if (!isValidSlug(environment)) throw new CliError(`invalid slug: ${environment}`, EXIT.usage);

  const envExists = detail.environments.some((e) => e.slug === environment);
  if (!envExists) {
    const available = detail.environments.map((e) => e.slug).join(", ") || "(none)";
    throw new CliError(
      `environment "${environment}" does not exist in project "${project}" (available: ${available})`,
      EXIT.general,
    );
  }

  const data: ProjectFile = { api: ctx.apiUrl, org: ctx.org, project, environment };
  saveProjectFile(path, data);
  process.stderr.write(
    `Wrote ${PROJECT_FILE} (${ctx.org}/${project}/${environment}). Commit it; it holds no secrets.\n`,
  );
  return 0;
}
