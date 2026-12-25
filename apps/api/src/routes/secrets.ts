import {
  batchSecretsSchema,
  copySecretsSchema,
  LIMITS,
  linkSecretsSchema,
  putSecretSchema,
  restoreSecretSchema,
  SEAL_BATCH,
  SEAL_HEADER,
  type SealedRevealResponse,
  type SecretRevealResponse,
  SHARED_PROJECT,
  sealContext,
  sealedBodySchema,
  sealValue,
  secretKeySchema,
} from "@hush/shared";
import { and, eq, isNull } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { z } from "zod";
import { authorize } from "../auth/policy";
import type { AppEnv } from "../context";
import type { Keyring } from "../crypto/keyring";
import type { Vault } from "../crypto/vault";
import type { Db } from "../db/client";
import { environments, projects } from "../db/schema";
import { HttpError, notFound } from "../errors";
import { audit } from "../services/audit";
import type { Reads } from "../services/reads";
import type { SealKeys } from "../services/seal-keys";
import {
  batchSecrets,
  copySecrets,
  deleteSecret,
  linkSecrets,
  listSecretVersions,
  type OpenSecretFn,
  putSecret,
  resolveActor,
  restoreSecret,
  revealSecret,
  unlinkSecret,
} from "../services/secrets";
import { readEnvironment } from "../services/shared-keys";
import { listEnvironmentSecrets } from "../services/stats";
import { parseBody, parseJson, parseValue } from "./validate";

const reached = (out: { reached: string[] }) => (out.reached.length > 0 ? { reached: out.reached } : {});

/** Whether the caller may use every shared key of the org. */
function canReach(c: Context<AppEnv>): boolean {
  const org = c.get("org");
  try {
    authorize(c.get("principal"), "secret.read", { orgId: org.id, projectId: SHARED_PROJECT }, org.role);
    return true;
  } catch {
    return false;
  }
}

const badSealKey = () => new HttpError(400, "validation_failed", "This page is out of date. Reload it and try again.");

/** Mounted at `/v1/orgs/:org/projects/:project/envs/:env`. */
export function secretRoutes(db: Db, vault: Vault, reads: Reads, sealKeys: SealKeys, openSecretFn?: OpenSecretFn) {
  /** New values. A browser must send them locked, so the web server in between cannot read them. */
  async function parseWrite<T>(c: Context<AppEnv>, key: string, schema: z.ZodType<T>): Promise<T> {
    if (c.get("principal").kind !== "session") return parseJson(c, schema);
    const { sealed } = await parseJson(c, sealedBodySchema).catch(() => {
      throw badSealKey();
    });
    const context = sealContext({
      org: c.get("org").slug,
      project: c.get("project").slug,
      env: c.get("environment").slug,
      key,
    });
    const text = await sealKeys.open(sealed, context).catch(() => {
      // Mostly a page that got its key just before a restart.
      throw new HttpError(400, "validation_failed", "The connection was interrupted. Nothing was saved. Try again.");
    });
    if (Buffer.byteLength(text) > LIMITS.bodyMaxBytes)
      throw new HttpError(400, "validation_failed", "Request body is larger than 1 MiB.");
    return parseBody(text, schema);
  }

  const app = new Hono<AppEnv>();

  app.get("/secrets", (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    const principal = c.get("principal");
    authorize(principal, "secret.list", { orgId: org.id, projectId: project.id, environmentId: env.id }, org.role);
    return c.json(listEnvironmentSecrets(db, principal, org.id, project.id, env.id, env.revision));
  });

  app.post("/secrets/batch", async (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    const principal = c.get("principal");
    authorize(principal, "secret.write", { orgId: org.id, projectId: project.id, environmentId: env.id }, org.role);
    const input = await parseWrite(c, SEAL_BATCH, batchSecretsSchema);
    const ref = { orgId: org.id, projectId: project.id, environmentId: env.id };
    const actor = resolveActor(db, principal);
    const result = await vault.write(ref, (kr) =>
      batchSecrets(db, kr, ref, input, actor, (tx, out) => {
        audit(tx, c, "secrets.batch", {
          ...ref,
          projectSlug: project.slug,
          environmentSlug: env.slug,
          metadata: {
            created: out.created,
            updated: out.updated,
            deleted: out.deleted,
            ...reached(out),
          },
        });
      }),
    );
    return c.json(result);
  });

  app.post("/secrets/copy", async (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    const principal = c.get("principal");
    authorize(principal, "secret.write", { orgId: org.id, projectId: project.id, environmentId: env.id }, org.role);

    const input = await parseJson(c, copySecretsSchema);
    const srcProject = db
      .select()
      .from(projects)
      .where(and(eq(projects.orgId, org.id), eq(projects.slug, input.fromProject), isNull(projects.deletedAt)))
      .get();
    if (!srcProject) throw notFound();

    const srcEnv = db
      .select()
      .from(environments)
      .where(
        and(
          eq(environments.orgId, org.id),
          eq(environments.projectId, srcProject.id),
          eq(environments.slug, input.fromEnv),
        ),
      )
      .get();
    if (!srcEnv) throw notFound();

    authorize(
      principal,
      "secret.read",
      { orgId: org.id, projectId: srcProject.id, environmentId: srcEnv.id },
      org.role,
    );

    if (srcEnv.id === env.id) {
      throw new HttpError(400, "validation_failed", "Source and target environments must be different.");
    }

    const srcRef = { orgId: org.id, projectId: srcProject.id, environmentId: srcEnv.id };
    const dstRef = { orgId: org.id, projectId: project.id, environmentId: env.id };
    const actor = resolveActor(db, principal);

    // Linking gives lasting access to a shared key, so it takes more than a token for one project.
    const mayLink = canReach(c);
    const copy = (from: Keyring, to: Keyring) =>
      copySecrets(db, from, to, srcRef, dstRef, input.overwrite, actor, {
        openSecretFn,
        mayLink,
        onTx: (tx, out) => {
          audit(tx, c, "secrets.copy", {
            ...dstRef,
            projectSlug: project.slug,
            environmentSlug: env.slug,
            metadata: {
              fromProject: srcProject.slug,
              fromEnv: srcEnv.slug,
              copied: out.copied,
              skipped: out.skipped,
              ...(out.linked.length > 0 ? { linked: out.linked } : {}),
            },
          });
        },
      });
    const result = await vault.write(dstRef, (to) => readEnvironment(db, vault, srcRef, (from) => copy(from, to)));
    return c.json(result);
  });

  app.get("/secrets/:key", async (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    authorize(
      c.get("principal"),
      "secret.read",
      { orgId: org.id, projectId: project.id, environmentId: env.id },
      org.role,
    );
    // A browser gets its value locked to a key only that tab has. Refuse before anything is unlocked.
    const session = c.get("principal").kind === "session";
    const sealKey = c.req.header(SEAL_HEADER);
    if (session && !sealKey) throw badSealKey();
    reads.requireConfirmed(c);
    const ref = { orgId: org.id, projectId: project.id, environmentId: env.id };
    const { secret, shared } = await readEnvironment(db, vault, ref, (kr) =>
      revealSecret(db, kr, ref, c.req.param("key"), openSecretFn),
    );
    const { value, ...rest } = secret;
    const context = sealContext({ org: org.slug, project: project.slug, env: env.slug, key: rest.key });
    const sealed = sealKey
      ? await sealValue(value, sealKey, context).catch(() => {
          throw badSealKey();
        })
      : null;
    const body: SecretRevealResponse | SealedRevealResponse = sealed ? { ...rest, sealed } : { ...rest, value };
    reads.reveal(c, env.id, rest.key);
    db.transaction((tx) =>
      audit(tx, c, "secret.reveal", {
        ...ref,
        projectSlug: project.slug,
        environmentSlug: env.slug,
        secretKey: rest.key,
        shared,
      }),
    );
    c.header("Cache-Control", "private, no-store");
    return c.json(body);
  });

  app.put("/secrets/:key", async (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    const principal = c.get("principal");
    authorize(principal, "secret.write", { orgId: org.id, projectId: project.id, environmentId: env.id }, org.role);
    const key = parseValue(c.req.param("key"), secretKeySchema, "key");
    const input = await parseWrite(c, key, putSecretSchema);
    const ref = { orgId: org.id, projectId: project.id, environmentId: env.id };
    const actor = resolveActor(db, principal);
    const ifMatch = c.req.header("if-match");

    const res = await vault.write(ref, (kr) =>
      putSecret(db, kr, ref, key, input.value, actor, {
        ifMatch,
        onTx: (tx, out) => {
          audit(tx, c, out.created ? "secret.create" : "secret.update", {
            ...ref,
            projectSlug: project.slug,
            environmentSlug: env.slug,
            secretKey: out.key,
            metadata: { version: out.version, ...reached(out) },
          });
        },
      }),
    );
    return c.json({ key: res.key, version: res.version }, res.created ? 201 : 200);
  });

  app.delete("/secrets/:key", (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    authorize(
      c.get("principal"),
      "secret.write",
      { orgId: org.id, projectId: project.id, environmentId: env.id },
      org.role,
    );
    const ref = { orgId: org.id, projectId: project.id, environmentId: env.id };
    deleteSecret(db, ref, c.req.param("key"), (tx, info) => {
      audit(tx, c, info.unlinked ? "secret.unlink" : "secret.delete", {
        ...ref,
        projectSlug: project.slug,
        environmentSlug: env.slug,
        secretKey: info.key,
        metadata: { version: info.version },
      });
    });
    return c.body(null, 204);
  });

  app.get("/secrets/:key/versions", (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    authorize(
      c.get("principal"),
      "secret.list",
      { orgId: org.id, projectId: project.id, environmentId: env.id },
      org.role,
    );
    const ref = { orgId: org.id, projectId: project.id, environmentId: env.id };
    return c.json(listSecretVersions(db, ref, c.req.param("key")));
  });

  app.post("/secrets/:key/restore", async (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    const principal = c.get("principal");
    authorize(principal, "secret.write", { orgId: org.id, projectId: project.id, environmentId: env.id }, org.role);
    const input = await parseJson(c, restoreSecretSchema);
    const ref = { orgId: org.id, projectId: project.id, environmentId: env.id };
    const actor = resolveActor(db, principal);
    const result = await vault.write(ref, (kr) =>
      restoreSecret(db, kr, ref, c.req.param("key"), input.version, actor, {
        openSecretFn,
        onTx: (tx, info) => {
          audit(tx, c, "secret.restore", {
            ...ref,
            projectSlug: project.slug,
            environmentSlug: env.slug,
            secretKey: info.key,
            metadata: { fromVersion: info.fromVersion, version: info.version, ...reached(info) },
          });
        },
      }),
    );
    return c.json(result);
  });

  app.post("/links", async (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    const principal = c.get("principal");
    authorize(principal, "secret.write", { orgId: org.id, projectId: project.id, environmentId: env.id }, org.role);
    authorize(principal, "secret.read", { orgId: org.id, projectId: SHARED_PROJECT }, org.role);
    const input = await parseJson(c, linkSecretsSchema);
    const ref = { orgId: org.id, projectId: project.id, environmentId: env.id };
    const result = linkSecrets(db, ref, input, resolveActor(db, principal), (tx, out) => {
      for (const { key, shared, replaced } of out.made) {
        audit(tx, c, "secret.link", {
          ...ref,
          projectSlug: project.slug,
          environmentSlug: env.slug,
          secretKey: key,
          metadata: { shared: shared.key, sharedEnv: shared.env, replaced },
        });
      }
    });
    return c.json(result);
  });

  app.delete("/links/:key", async (c) => {
    const org = c.get("org");
    const project = c.get("project");
    const env = c.get("environment");
    const principal = c.get("principal");
    const where = { orgId: org.id, projectId: project.id, environmentId: env.id };
    authorize(principal, "secret.write", where, org.role);
    authorize(principal, "secret.read", where, org.role);
    const actor = resolveActor(db, principal);
    const result = await vault.write(where, (to) =>
      readEnvironment(db, vault, where, (from) =>
        unlinkSecret(db, from, to, where, c.req.param("key"), actor, {
          openSecretFn,
          onTx: (tx, info) => {
            audit(tx, c, "secret.unlink", {
              ...where,
              projectSlug: project.slug,
              environmentSlug: env.slug,
              secretKey: info.key,
              metadata: { shared: info.source.key, sharedEnv: info.source.env, version: info.version },
              shared: info.shared,
            });
          },
        }),
      ),
    );
    return c.json(result);
  });

  return app;
}
