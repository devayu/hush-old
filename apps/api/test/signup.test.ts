import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { baseSlugFromEmail, ensurePersonalOrg } from "../src/auth/personal-org";
import { orgMembers, orgs, users } from "../src/db/schema";
import { makeTestApp, proxyHeaders, seedUser, signUp } from "./helpers";

describe("signup modes", () => {
  test("first-user: first sign-up succeeds with personal org + owner membership", async () => {
    const t = makeTestApp();
    const res = await signUp(t, "Me.Dev+x@example.com");
    expect(res.status).toBe(200);
    const { user } = (await res.json()) as { user: { id: string } };
    const m = t.db
      .select({ role: orgMembers.role, slug: orgs.slug, name: orgs.name })
      .from(orgMembers)
      .innerJoin(orgs, eq(orgs.id, orgMembers.orgId))
      .where(eq(orgMembers.userId, user.id))
      .all();
    expect(m).toEqual([{ role: "owner", slug: "me-dev-x", name: "Personal" }]);
  });

  test("first-user: second sign-up is rejected with signup_closed", async () => {
    const t = makeTestApp();
    expect((await signUp(t, "first@x.dev")).status).toBe(200);
    const res = await signUp(t, "second@x.dev");
    expect(res.status).toBe(403);
    expect(await res.text()).toContain("signup_closed");
    expect(t.db.select().from(users).all().length).toBe(1);
  });

  test("open mode allows more users", async () => {
    const t = makeTestApp({ config: { signupMode: "open" } });
    expect((await signUp(t, "first@x.dev")).status).toBe(200);
    expect((await signUp(t, "second@x.dev")).status).toBe(200);
    expect(t.db.select().from(orgs).all().length).toBe(2);
  });

  test("org slug collisions get a random suffix", async () => {
    const t = makeTestApp({ config: { signupMode: "open" } });
    await signUp(t, "me@a.dev");
    await signUp(t, "me@b.dev");
    const slugs = t.db
      .select({ slug: orgs.slug })
      .from(orgs)
      .all()
      .map((r) => r.slug);
    expect(slugs[0]).toBe("me");
    expect(slugs[1]).toMatch(/^me-[a-z0-9]{4}$/);
  });

  test("ensurePersonalOrg is idempotent", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");
    const a = ensurePersonalOrg(t.db, { id: s.userId, email: "me@x.dev" });
    const b = ensurePersonalOrg(t.db, { id: s.userId, email: "me@x.dev" });
    expect(a).toEqual(b);
    expect(a.slug).toBe(s.orgSlug);
    expect(t.db.select().from(orgs).all().length).toBe(1);
    expect(t.db.select().from(orgMembers).all().length).toBe(1);
  });

  test("/v1/me via session returns user and personal org", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "me@x.dev");
    const res = await t.app.request("/v1/me", { headers: proxyHeaders({ cookie: s.cookie }) });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { user: { email: string }; orgs: { slug: string; role: string }[]; token: null };
    expect(body.user.email).toBe("me@x.dev");
    expect(body.orgs).toEqual([expect.objectContaining({ slug: "me", role: "owner", name: "Personal" })]);
    expect(body.token).toBeNull();
  });

  test("an org never takes the address of a page", async () => {
    const t = makeTestApp();
    const s = await seedUser(t, "security@x.dev");
    expect(s.orgSlug).toMatch(/^security-[a-z0-9]{4}$/);
  });

  test("baseSlugFromEmail", () => {
    expect(baseSlugFromEmail("Ayush.M@x.dev")).toBe("ayush-m");
    expect(baseSlugFromEmail(`${"a".repeat(60)}@x.dev`)).toHaveLength(40);
    expect(baseSlugFromEmail("__@x.dev")).toBe("personal");
  });
});
