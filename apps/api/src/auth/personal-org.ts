import { RESERVED_ORG_SLUGS } from "@hush/shared";
import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { orgMembers, orgs } from "../db/schema";
import { newId } from "../ids";

export function baseSlugFromEmail(email: string): string {
  const local = (email.split("@")[0] ?? "").toLowerCase();
  const slug = local
    .replace(/[^a-z0-9]/g, "-")
    .replace(/^-+/, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug || "personal";
}

function randomSuffix(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
}

/**
 * Idempotent: if the user has no membership, create the `Personal` org and an
 * `owner` membership in one transaction. Returns the org slug the user owns.
 */
export function ensurePersonalOrg(db: Db, user: { id: string; email: string }): { orgId: string; slug: string } {
  return db.transaction((tx) => {
    const existing = tx
      .select({ orgId: orgs.id, slug: orgs.slug })
      .from(orgMembers)
      .innerJoin(orgs, eq(orgs.id, orgMembers.orgId))
      .where(eq(orgMembers.userId, user.id))
      .get();
    if (existing) return existing;

    const base = baseSlugFromEmail(user.email);
    let slug = RESERVED_ORG_SLUGS.includes(base) ? `${base}-${randomSuffix()}` : base;
    for (let i = 0; i < 20; i++) {
      const taken = tx.select({ id: orgs.id }).from(orgs).where(eq(orgs.slug, slug)).get();
      if (!taken) break;
      slug = `${base}-${randomSuffix()}`;
    }
    const orgId = newId();
    const now = new Date();
    tx.insert(orgs).values({ id: orgId, slug, name: "Personal", createdAt: now }).run();
    tx.insert(orgMembers).values({ orgId, userId: user.id, role: "owner", createdAt: now }).run();
    return { orgId, slug };
  });
}
