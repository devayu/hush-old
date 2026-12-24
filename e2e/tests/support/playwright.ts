import { surfaceOf } from "@e2e-dev/web/engine";
import { browser } from "../../e2e.config.ts";

/** The browser underneath, for what e2e has no words for: security keys and reading the network. */
export function playwright() {
  const engine = surfaceOf(browser);
  if (!engine) throw new Error("the browser is not running");
  return { page: engine.page(), context: engine.context() };
}

/** Everything this tab sends and receives from now on, as text. */
export function recordTraffic() {
  const seen: Promise<string>[] = [];
  const { page } = playwright();
  page.on("request", (r) => {
    seen.push(Promise.resolve(`${r.method()} ${r.url()}\n${r.postDataBuffer()?.toString("latin1") ?? ""}`));
  });
  page.on("response", (r) => {
    seen.push(
      r.body().then(
        (body) => body.toString("latin1"),
        () => "", // Redirects have no body.
      ),
    );
  });
  return async () => (await Promise.all(seen)).join("\n");
}
