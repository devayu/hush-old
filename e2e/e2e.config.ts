import { web } from "@e2e-dev/web";
import { defineConfig } from "e2e";
import { hush, WEB_PORT } from "./services/hush.ts";

const page = globalThis as { hushBrowser?: ReturnType<typeof web> };
/**
 * The browser of this process. e2e reads this file apart from the tests, so a second copy would be a browser
 * that never started.
 */
page.hushBrowser ??= web({ viewport: { width: 1280, height: 860 }, reducedMotion: "reduce" });
export const browser = page.hushBrowser;

/**
 * A real API and the production build of the dashboard, on a throwaway database. No model is configured:
 * every step is exact, so a run costs nothing and no screen of hush is sent to anyone.
 */
export default defineConfig({
  projectId: "hush",
  services: { hush },
  targets: [
    {
      name: "web",
      engine: browser,
      app: {
        url: `http://localhost:${WEB_PORT}`,
        readyUrl: `http://localhost:${WEB_PORT}/login`,
        command: {
          executable: "../apps/web/node_modules/.bin/next",
          args: ["start", "../apps/web", "--port", "{port}"],
          env: ({ services }) => ({
            HUSH_API_URL: services.hush.apiUrl,
            HUSH_PROXY_SECRET: services.hush.proxySecret,
          }),
          log: ".e2e/logs/web.log",
        },
      },
    },
  ],
  timeout: 60_000,
  actionTimeout: 10_000,
  assertionTimeout: 8_000,
});
