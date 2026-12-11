import { createApp } from "./app";
import { createAuth } from "./auth/better-auth";
import { ConfigError, loadConfig } from "./config";
import { KeyringError } from "./crypto/keyring";
import { createDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { createLogger } from "./log";

function boot() {
  let config: ReturnType<typeof loadConfig>;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError || e instanceof KeyringError) {
      console.error(
        JSON.stringify({ ts: new Date().toISOString(), level: "error", msg: "config_error", detail: e.message }),
      );
      process.exit(1);
    }
    throw e;
  }
  const log = createLogger(config.logLevel);
  const db = createDb(config.dbPath);
  runMigrations(db);
  const auth = createAuth(db, config);
  const app = createApp({ db, auth, config, log });
  const server = Bun.serve({ port: config.port, hostname: "127.0.0.1", fetch: app.fetch });
  log.info("listening", { port: server.port, version: config.version });
}

boot();
