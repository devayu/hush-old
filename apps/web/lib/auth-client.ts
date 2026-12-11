"use client";

import { createAuthClient } from "better-auth/react";

/** Talks only to this origin; `/api/auth/*` is proxied server-side to the API. */
export const authClient = createAuthClient({ basePath: "/api/auth" });
