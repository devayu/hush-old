import type { Db } from "./db/client";
import type { Logger } from "./log";

/** The host kills the process some seconds after it asks it to stop. Requests that take longer are lost. */
const PATIENCE_MS = 8_000;

/**
 * A new version cannot start before this one is gone, because both need the same disk. So: take no new
 * requests, answer the ones that are running, close the database, and leave at once.
 */
export function stopOnSignal(server: Bun.Server<undefined>, db: Db, log: Logger) {
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    const started = performance.now();
    void server.stop();
    while (server.pendingRequests > 0 && performance.now() - started < PATIENCE_MS) await Bun.sleep(20);
    // Connections nobody uses would keep the process alive.
    void server.stop(true);
    log.info("stopped", { ms: Math.round(performance.now() - started), cutOff: server.pendingRequests });
    db.$client.close();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}
