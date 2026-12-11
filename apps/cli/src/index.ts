#!/usr/bin/env bun
import { type ParseArgsConfig, parseArgs } from "node:util";
import { cacheClear } from "./commands/cache";
import { get } from "./commands/get";
import { importSecrets } from "./commands/import";
import { init } from "./commands/init";
import { login } from "./commands/login";
import { logout } from "./commands/logout";
import { ls } from "./commands/ls";
import { pull } from "./commands/pull";
import { rm } from "./commands/rm";
import { run } from "./commands/run";
import { set } from "./commands/set";
import { tokenCreate, tokenLs, tokenRevoke } from "./commands/token";
import { whoami } from "./commands/whoami";
import { CliError, EXIT } from "./errors";
import { VERSION } from "./http";

const HELP = `quickie ${VERSION} - developer secrets

usage:
  quickie login [--api URL]                                      store an API token
  quickie logout [--keep-token]                                  revoke current token, clear its cache and host entry
  quickie whoami [--json]                                        show current user, org, token and resolved target
  quickie init [-p P] [-e E] [--org O] [--force]                 write .quickie.json (interactive picker without -p)
  quickie run [options] -- <cmd> [args...]                       run <cmd> with secrets injected
  quickie pull [-p P] [-e E] [--format dotenv|shell|json] [-o F] export secrets to file or pipe (never cached)
  quickie ls [-p P] [-e E] [--reveal] [--json]                   list secrets
  quickie get <KEY> [-p P] [-e E]                                print one secret value
  quickie set <KEY> | <KEY=VALUE> [-p P] [-e E]                  create or update a secret
  quickie rm <KEY> [-y] [-p P] [-e E]                            delete a secret
  quickie import <FILE> [--overwrite] [-p P] [-e E]              import secrets from a .env file
  quickie token create --name N [-p P] [-e E] [--read-only] [--expires-days D]
  quickie token ls [--json]                                      list org tokens
  quickie token revoke <ID>                                      revoke token and drop its local cache
  quickie cache clear                                            delete local cache and keychain item

run options:
  --preserve-env[=K1,K2]  keep existing shell env vars (all, or listed keys)
  --command <sh>          run via sh -c <sh> instead of -- <cmd>
  --no-cache              bypass local cache (no read or write)
  --refresh               ignore TTL; must reach API
  --no-stale              do not fall back to stale cache when API is unreachable

global options:
  --api <url>             API base URL
  --org <slug>            organization slug
  -p, --project <slug>    project slug
  -e, --env <slug>        environment slug
  -h, --help              show this help
  -v, --version           print the version
`;

type OptionsSchema = NonNullable<ParseArgsConfig["options"]>;

const BASE_OPTIONS = {
  help: { type: "boolean", short: "h" },
  api: { type: "string" },
  org: { type: "string" },
} satisfies OptionsSchema;

const TARGET_OPTIONS = {
  ...BASE_OPTIONS,
  project: { type: "string", short: "p" },
  env: { type: "string", short: "e" },
} satisfies OptionsSchema;

/** Flags that take a following value token (used only to locate the subcommand positional). */
const VALUE_FLAGS = new Set([
  "--api",
  "--org",
  "-p",
  "--project",
  "-e",
  "--env",
  "--command",
  "--format",
  "-o",
  "--out",
  "--name",
  "--expires-days",
]);

function extractCommandName(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a.startsWith("-")) {
      if (!a.includes("=") && VALUE_FLAGS.has(a)) i++;
      continue;
    }
    return a;
  }
  return undefined;
}

/**
 * Extracts `--preserve-env` (boolean all) and `--preserve-env=K1,K2` (specific keys)
 * before `parseArgs`, since `node:util` does not allow an option to be both boolean and string.
 */
function extractPreserveEnv(args: string[]): { args: string[]; preserveEnv: true | string[] | undefined } {
  const rest: string[] = [];
  let preserveEnv: true | string[] | undefined;
  for (const a of args) {
    if (a === "--preserve-env") {
      preserveEnv = true;
    } else if (a.startsWith("--preserve-env=")) {
      const list = a
        .slice("--preserve-env=".length)
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (preserveEnv !== true) {
        preserveEnv = preserveEnv ? [...preserveEnv, ...list] : list;
      }
    } else {
      rest.push(a);
    }
  }
  return { args: rest, preserveEnv };
}

function parseCommand<T extends OptionsSchema>(args: string[], options: T) {
  return parseArgs({ args, allowPositionals: true, strict: true, options });
}

async function main(argv: string[]): Promise<number> {
  const dash = argv.indexOf("--");
  const own = dash === -1 ? argv : argv.slice(0, dash);
  const child = dash === -1 ? [] : argv.slice(dash + 1);

  const cmd = extractCommandName(own);

  if (!cmd) {
    const { values } = parseCommand(own, {
      ...BASE_OPTIONS,
      version: { type: "boolean", short: "v" },
    });
    if (values.version) {
      process.stdout.write(`${VERSION}\n`);
      return 0;
    }
    process.stdout.write(HELP);
    return values.help ? 0 : EXIT.usage;
  }

  switch (cmd) {
    case "login": {
      const { values, positionals } = parseCommand(own, BASE_OPTIONS);
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) throw new CliError("usage: quickie login [--api URL]", EXIT.usage);
      return await login({ api: values.api });
    }

    case "logout": {
      const { values, positionals } = parseCommand(own, {
        ...BASE_OPTIONS,
        "keep-token": { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) throw new CliError("usage: quickie logout [--keep-token]", EXIT.usage);
      return await logout({ api: values.api, org: values.org, keepToken: values["keep-token"] });
    }

    case "whoami": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        json: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) throw new CliError("usage: quickie whoami [--json]", EXIT.usage);
      return await whoami({
        api: values.api,
        org: values.org,
        project: values.project,
        env: values.env,
        json: values.json,
      });
    }

    case "init": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        force: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) {
        throw new CliError("usage: quickie init [-p project] [-e env] [--org org] [--force]", EXIT.usage);
      }
      return await init({
        api: values.api,
        org: values.org,
        project: values.project,
        env: values.env,
        force: values.force,
      });
    }

    case "run": {
      const { args: cleaned, preserveEnv } = extractPreserveEnv(own);
      const { values, positionals } = parseCommand(cleaned, {
        ...TARGET_OPTIONS,
        command: { type: "string" },
        "no-cache": { type: "boolean" },
        refresh: { type: "boolean" },
        "no-stale": { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) {
        throw new CliError(
          'usage: quickie run [-p project] [-e env] [--command "<sh>"] -- <command> [args...]',
          EXIT.usage,
        );
      }
      if (dash === -1 && values.command === undefined) {
        throw new CliError(
          'usage: quickie run [-p project] [-e env] [--command "<sh>"] -- <command> [args...]',
          EXIT.usage,
        );
      }
      return await run(
        {
          api: values.api,
          org: values.org,
          project: values.project,
          env: values.env,
          preserveEnv,
          command: values.command,
          noCache: values["no-cache"],
          refresh: values.refresh,
          noStale: values["no-stale"],
        },
        child,
      );
    }

    case "pull": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        format: { type: "string" },
        out: { type: "string", short: "o" },
        "add-gitignore": { type: "boolean" },
        force: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1) {
        throw new CliError(
          "usage: quickie pull [-p project] [-e env] [--format dotenv|shell|json] [-o FILE] [--add-gitignore] [--force]",
          EXIT.usage,
        );
      }
      return await pull({
        api: values.api,
        org: values.org,
        project: values.project,
        env: values.env,
        format: values.format,
        out: values.out,
        addGitignore: values["add-gitignore"],
        force: values.force,
      });
    }

    case "ls": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        reveal: { type: "boolean" },
        json: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length > 1)
        throw new CliError("usage: quickie ls [-p project] [-e env] [--reveal] [--json]", EXIT.usage);
      return await ls({
        api: values.api,
        org: values.org,
        project: values.project,
        env: values.env,
        reveal: values.reveal,
        json: values.json,
      });
    }

    case "get": {
      const { values, positionals } = parseCommand(own, TARGET_OPTIONS);
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length !== 2) throw new CliError("usage: quickie get <KEY> [-p project] [-e env]", EXIT.usage);
      return await get({ api: values.api, org: values.org, project: values.project, env: values.env }, positionals[1]);
    }

    case "set": {
      const { values, positionals } = parseCommand(own, TARGET_OPTIONS);
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length !== 2) {
        throw new CliError("usage: quickie set <KEY> | <KEY=VALUE> [-p project] [-e env]", EXIT.usage);
      }
      return await set({ api: values.api, org: values.org, project: values.project, env: values.env }, positionals[1]);
    }

    case "rm": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        yes: { type: "boolean", short: "y" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length !== 2) {
        throw new CliError("usage: quickie rm <KEY> [-y] [-p project] [-e env]", EXIT.usage);
      }
      return await rm(
        { api: values.api, org: values.org, project: values.project, env: values.env, yes: values.yes },
        positionals[1],
      );
    }

    case "import": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        overwrite: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals.length !== 2) {
        throw new CliError("usage: quickie import <FILE> [--overwrite] [-p project] [-e env]", EXIT.usage);
      }
      return await importSecrets(
        { api: values.api, org: values.org, project: values.project, env: values.env, overwrite: values.overwrite },
        positionals[1],
      );
    }

    case "token": {
      const { values, positionals } = parseCommand(own, {
        ...TARGET_OPTIONS,
        name: { type: "string" },
        "read-only": { type: "boolean" },
        "expires-days": { type: "string" },
        json: { type: "boolean" },
      });
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      const sub = positionals[1];
      if (sub === "create") {
        if (positionals.length > 2) {
          throw new CliError(
            "usage: quickie token create --name <N> [-p P] [-e E] [--read-only] [--expires-days D]",
            EXIT.usage,
          );
        }
        return await tokenCreate({
          api: values.api,
          org: values.org,
          name: values.name,
          project: values.project,
          env: values.env,
          readOnly: values["read-only"],
          expiresDays: values["expires-days"],
        });
      }
      if (sub === "ls") {
        if (positionals.length > 2) throw new CliError("usage: quickie token ls [--json]", EXIT.usage);
        return await tokenLs({ api: values.api, org: values.org, json: values.json });
      }
      if (sub === "revoke") {
        if (positionals.length !== 3) throw new CliError("usage: quickie token revoke <ID>", EXIT.usage);
        return await tokenRevoke({ api: values.api, org: values.org }, positionals[2]);
      }
      throw new CliError("usage: quickie token <create|ls|revoke> ...", EXIT.usage);
    }

    case "cache": {
      const { values, positionals } = parseCommand(own, BASE_OPTIONS);
      if (values.help) {
        process.stdout.write(HELP);
        return 0;
      }
      if (positionals[1] === "clear" && positionals.length === 2) {
        return await cacheClear();
      }
      throw new CliError("usage: quickie cache clear", EXIT.usage);
    }

    default:
      throw new CliError(`unknown command: ${cmd} (see quickie --help)`, EXIT.usage);
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  if (e instanceof CliError) {
    process.stderr.write(`quickie: ${e.message}\n`);
    process.exitCode = e.exitCode;
  } else if (e instanceof TypeError && "code" in e && String(e.code).startsWith("ERR_PARSE_ARGS")) {
    process.stderr.write(`quickie: ${e.message}\n`);
    process.exitCode = EXIT.usage;
  } else {
    process.stderr.write(`quickie: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = EXIT.general;
  }
}
