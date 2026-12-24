import { createApp } from "./app";
import { createAuth } from "./auth/better-auth";
import { scheduleBackups } from "./backup";
import { ConfigError, loadConfig } from "./config";
import { KeyringError } from "./crypto/keyring";
import { masterKeys } from "./crypto/master";
import { createVault } from "./crypto/vault";
import { createDb } from "./db/client";
import { runMigrations } from "./db/migrate";
import { createLogger } from "./log";
import { scheduleErasure } from "./services/erase";
import { createMailer } from "./services/mailer";
import { stopOnSignal } from "./shutdown";
import { createVercel } from "./vercel";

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
  const db = createDb(config.dbPath, process.env.NODE_ENV === "production");
  runMigrations(db);
  const auth = createAuth(db, config, createMailer(config, log));
  const vault = createVault(db, masterKeys(config), log);
  const vercel = createVercel({ db, vault, config, log, alerts: auth.alerts });
  const app = createApp({ db, auth, config, vault, log, vercel });
  scheduleErasure(db, log);
  void vault.upkeep();
  setInterval(vault.upkeep, 3_600_000).unref();
  vercel?.sync.schedule();
  if (process.env.HUSH_BACKUP_BUCKET) scheduleBackups(db, vault.keys, log);
  const server = Bun.serve({ port: config.port, hostname: process.env.HUSH_HOST ?? "127.0.0.1", fetch: app.fetch });
  stopOnSignal(server, db, log);
  log.info("listening", {
    port: server.port,
    version: config.version,
    masterKey: config.kms ? (config.masterKeys ? "kms, local key still loaded" : "kms") : "local",
  });
}

boot();
